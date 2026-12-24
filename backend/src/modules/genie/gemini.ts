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
  GEMINI_TIMEOUT: 'Gemini request timed out',
  GEMINI_RATE_LIMITED: 'Gemini rate limit or quota reached',
  GEMINI_UNAVAILABLE: 'Gemini unavailable',
};

export class GeminiFailure extends Error {
  readonly code: keyof typeof messages;
  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.code = code;
  }
}

// Keep provider payloads (including prompt data) out of logs and client errors.
function failure(error: unknown) {
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 402)
    return new Error(
      'Gemini billing unavailable. Check the API project billing settings',
    );
  if (status === 429) return new GeminiFailure('GEMINI_RATE_LIMITED');
  if (status === 503) return new GeminiFailure('GEMINI_UNAVAILABLE');
  if (status === 400 || status === 401 || status === 403 || status === 404)
    return new Error(
      'Gemini rejected the request. Check the API key and model access',
    );
  if (
    status === 408 ||
    status === 504 ||
    (error instanceof Error &&
      ['AbortError', 'TimeoutError'].includes(error.name))
  )
    return new GeminiFailure('GEMINI_TIMEOUT');
  return new Error('Gemini unavailable');
}

export class GeminiService {
  private client?: GoogleGenAI;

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
  ) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new Error('GEMINI_API_KEY is missing');
    const model = geminiModel();
    const start = performance.now();
    let response;
    try {
      this.client ??= new GoogleGenAI({
        apiKey,
        httpOptions: { timeout: 20_000, retryOptions: { attempts: 1 } },
      });
      response = await this.client.models.generateContent({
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
    } catch (error) {
      throw failure(error);
    }
    // Keep the original parts (including function call signatures) for the next round.
    const content = response.candidates?.[0]?.content;
    if (!content?.parts?.length) throw new Error('Gemini returned no text');
    const usage = response.usageMetadata;
    return {
      model,
      content,
      latencyMs: Math.round(performance.now() - start),
      inputTokens: usage?.promptTokenCount,
      outputTokens: usage?.candidatesTokenCount,
      thinkingTokens: usage?.thoughtsTokenCount,
      totalTokens: usage?.totalTokenCount,
    };
  }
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
