import {
  ApiError,
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
} from '@google/genai';

export function geminiModel() {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
}

const messages = {
  GEMINI_KEY_MISSING: 'GEMINI_API_KEY is missing',
  GEMINI_BILLING:
    'Gemini billing unavailable. Check the API project billing settings',
  GEMINI_REJECTED:
    'Gemini rejected the request. Check the API key and model access',
  GEMINI_EMPTY: 'Gemini returned no text',
  GEMINI_NETWORK: 'Gemini connection failed',
  GEMINI_QUEUE_FULL: 'Gemini queue is full',
  GEMINI_QUEUE_TIMEOUT: 'Gemini queue wait expired',
  GEMINI_TIMEOUT: 'Gemini request timed out',
  GEMINI_RATE_LIMITED: 'Gemini rate limit or quota reached',
  GEMINI_UNAVAILABLE: 'Gemini unavailable',
};

export function isGeminiCode(value: unknown): value is keyof typeof messages {
  return typeof value === 'string' && Object.hasOwn(messages, value);
}

export class GeminiFailure extends Error {
  readonly code: keyof typeof messages;
  readonly queueMs: number;
  readonly latencyMs: number;
  readonly providerStatus?: number;

  constructor(
    code: keyof typeof messages,
    queueMs = 0,
    latencyMs = 0,
    providerStatus?: number,
  ) {
    super(messages[code]);
    this.code = code;
    this.queueMs = queueMs;
    this.latencyMs = latencyMs;
    this.providerStatus = providerStatus;
  }
}

// Leave a small margin between admission here and the SDK starting its HTTP call.
const requestWindowMs = 60_250;
const maxConcurrentRequests = 2;
const maxQueuedRequests = 8;
const maxQueueWaitMs = 65_000;
export const providerPauseMs = 15_000;
export type Progress = (
  state: 'capacity' | 'minute' | 'provider' | 'retry' | 'running',
  seconds?: number,
) => void;

type QueuedRequest = {
  operation: () => Promise<unknown>;
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  progress?: Progress;
  waiting?: string;
};

class GeminiTraffic {
  private readonly startedAt: number[] = [];
  private readonly queue: QueuedRequest[] = [];
  private active = 0;
  private resumeAt = 0;
  private wake?: ReturnType<typeof setTimeout>;

  private readonly requestsPerMinute: number;

  constructor(requestsPerMinute: number) {
    this.requestsPerMinute = requestsPerMinute;
  }

  run<T>(
    signal: AbortSignal | undefined,
    operation: () => Promise<T>,
    progress?: Progress,
  ) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.queue.length >= maxQueuedRequests)
      return Promise.reject(new GeminiFailure('GEMINI_QUEUE_FULL'));

    return new Promise<T>((resolve, reject) => {
      const entry: QueuedRequest = {
        operation,
        progress,
        resolve: (result) => resolve(result as T),
        reject,
        signal,
      };
      entry.onAbort = () => {
        const index = this.queue.indexOf(entry);
        if (index < 0) return;
        this.queue.splice(index, 1);
        clearTimeout(entry.timer);
        reject(signal?.reason);
        this.drain();
      };
      signal?.addEventListener('abort', entry.onAbort, { once: true });
      entry.timer = setTimeout(() => {
        const index = this.queue.indexOf(entry);
        if (index < 0) return;
        this.queue.splice(index, 1);
        signal?.removeEventListener('abort', entry.onAbort!);
        reject(new GeminiFailure('GEMINI_QUEUE_TIMEOUT'));
        this.drain();
      }, maxQueueWaitMs);
      this.queue.push(entry);
      this.drain();
    });
  }

  private drain() {
    clearTimeout(this.wake);
    const now = Date.now();
    while (this.startedAt[0] <= now - requestWindowMs) this.startedAt.shift();

    while (
      now >= this.resumeAt &&
      this.active < maxConcurrentRequests &&
      this.startedAt.length < this.requestsPerMinute &&
      this.queue.length
    ) {
      const entry = this.queue.shift()!;
      clearTimeout(entry.timer);
      entry.signal?.removeEventListener('abort', entry.onAbort!);
      if (entry.signal?.aborted) {
        entry.reject(entry.signal.reason);
        continue;
      }

      if (entry.waiting) entry.progress?.('running');
      this.active++;
      this.startedAt.push(Date.now());
      void entry
        .operation()
        .then(entry.resolve, (error: unknown) => {
          // Pause already queued shoppers before releasing this slot.
          if (error instanceof ApiError && error.status === 429)
            this.resumeAt = Date.now() + providerPauseMs;
          entry.reject(error);
        })
        .finally(() => {
          this.active--;
          this.drain();
        });
    }
    if (!this.queue.length) return;
    // The last in-flight call can finish a full minute before a slot opens.
    const next =
      this.startedAt.length >= this.requestsPerMinute
        ? this.startedAt[0] + requestWindowMs
        : 0;
    const until = Math.max(next, this.resumeAt);
    const reason =
      until <= now ? 'capacity' : next >= this.resumeAt ? 'minute' : 'provider';
    for (const entry of this.queue) {
      const key = reason + until;
      if (entry.waiting === key) continue;
      entry.waiting = key;
      entry.progress?.(
        reason,
        until > now ? Math.ceil((until - now) / 1000) : undefined,
      );
    }
    if (until > now) this.wake = setTimeout(() => this.drain(), until - now);
  }
}

// Keep provider payloads (including prompt data) out of logs and client errors.
function failure(error: unknown) {
  if (error instanceof GeminiFailure) return error;
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 402) return new GeminiFailure('GEMINI_BILLING');
  if (status === 429) return new GeminiFailure('GEMINI_RATE_LIMITED');
  if (status === 400 || status === 401 || status === 403 || status === 404)
    return new GeminiFailure('GEMINI_REJECTED');
  if (
    status === 408 ||
    status === 504 ||
    (error instanceof Error &&
      ['AbortError', 'TimeoutError'].includes(error.name))
  )
    return new GeminiFailure('GEMINI_TIMEOUT');
  return new GeminiFailure(status ? 'GEMINI_UNAVAILABLE' : 'GEMINI_NETWORK');
}

export class GeminiService {
  private client?: GoogleGenAI;
  private readonly traffic = new GeminiTraffic(
    positiveInteger(process.env.GEMINI_REQUESTS_PER_MINUTE, 12),
  );

  async generate(prompt: string) {
    const { content, ...usage } = await this.turn([
      { role: 'user', parts: [{ text: prompt }] },
    ]);
    const text = content.parts
      ?.filter((p) => !p.thought)
      .map((p) => p.text)
      .join('')
      .trim();
    if (!text) throw new Error('Gemini returned no text');
    return { text, ...usage };
  }

  async turn(
    contents: Content[],
    functions: FunctionDeclaration[] = [],
    systemInstruction?: string,
    abortSignal?: AbortSignal,
    progress?: Progress,
  ) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new GeminiFailure('GEMINI_KEY_MISSING');
    const model = geminiModel();
    const queuedAt = performance.now();
    let providerStartedAt: number | undefined;
    let response;
    try {
      response = await this.traffic.run(
        abortSignal,
        async () => {
          providerStartedAt = performance.now();
          this.client ??= new GoogleGenAI({
            apiKey,
            httpOptions: { timeout: 20_000, retryOptions: { attempts: 1 } },
          });
          return this.client.models.generateContent({
            model,
            contents,
            config: {
              maxOutputTokens: functions.length ? 768 : 256,
              systemInstruction,
              abortSignal,
              tools: functions.length
                ? [{ functionDeclarations: functions }]
                : undefined,
            },
          });
        },
        progress,
      );
      if (!response.candidates?.[0]?.content?.parts?.length)
        throw new GeminiFailure('GEMINI_EMPTY');
    } catch (error) {
      const classified = failure(error);
      const finishedAt = performance.now();
      throw new GeminiFailure(
        classified.code,
        Math.round((providerStartedAt ?? finishedAt) - queuedAt),
        providerStartedAt !== undefined
          ? Math.round(finishedAt - providerStartedAt)
          : 0,
        error instanceof ApiError ? error.status : undefined,
      );
    }
    // Keep the original parts (including function call signatures) for the next round.
    const content = response.candidates[0].content;
    const usage = response.usageMetadata;
    return {
      model,
      content,
      queueMs: Math.round(providerStartedAt! - queuedAt),
      latencyMs: Math.round(performance.now() - providerStartedAt!),
      inputTokens: usage?.promptTokenCount,
      outputTokens: usage?.candidatesTokenCount,
      thinkingTokens: usage?.thoughtsTokenCount,
      totalTokens: usage?.totalTokenCount,
    };
  }
}

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

if (import.meta.main) {
  try {
    const { text, ...metrics } = await new GeminiService().generate(
      'Reply with exactly the word READY.',
    );
    if (text !== 'READY') throw new Error('Unexpected Gemini smoke test reply');
    console.log('Gemini passed.', JSON.stringify(metrics));
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Gemini check failed',
    );
    process.exitCode = 1;
  }
}
