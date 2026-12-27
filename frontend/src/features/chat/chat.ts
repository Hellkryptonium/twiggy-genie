import { queryOptions } from '@tanstack/react-query';
import { offline, withReference } from '../../lib/request';
import { sessionQuery } from '../auth/session';
import type { Cart } from '../cart/cart';
import type { allergens } from '../profile/profile';

export type Dish = {
  id: string;
  name: string;
  price: number;
  quantity?: number;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  allergens: (keyof typeof allergens)[];
  spice_level: number;
  rating: number;
  eta_minutes: number;
};
export type Preview = {
  id: string;
  cart: Cart;
  expires: number;
  second: boolean;
};
export type Tool = { name: string; ok?: boolean };
export const isApproval = (message: string) => /^yes[.!]?$/i.test(message);
export type Diagnostics = { calls: number; failed: number; ms: number };
export type Turn = {
  wait?: {
    state: 'minute' | 'provider' | 'capacity' | 'retry' | 'chat';
    until?: number;
  };
  diagnostics?: Diagnostics;
  message: string;
  reply: string;
  trace: Tool[];
  status?: string;
  limits?: { max?: number; maxEta?: number; spicy?: boolean };
  order_id?: string;
  dishes?: Dish[];
  can_browse?: boolean;
  can_show_more?: boolean;
  weather_used?: boolean;
};

export function historyQuery(profileId: string) {
  return queryOptions({
    queryKey: ['history', profileId],
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal, client }): Promise<Turn[]> => {
      const response = await fetch('/api/genie/history', {
        headers: { 'X-Profile-Id': profileId },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if ([401, 404, 409].includes(response.status))
        await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      if (!response.ok)
        throw new ChatError(withReference('Couldn’t load chat.', response));
      const { turns } = await response.json();
      // A transcript is not authorization to answer a checkout prompt.
      return turns.map(
        ({
          message,
          reply,
          trace,
          status,
          limits,
          order_id,
          dishes,
          can_browse,
          can_show_more,
          weather_used,
        }: Turn) => ({
          message,
          reply,
          trace: trace ?? [],
          status,
          limits,
          order_id,
          dishes,
          can_browse,
          can_show_more,
          weather_used,
        }),
      );
    },
  });
}

const interrupted =
  'Connection interrupted. Check your chat and cart before sending again.';
const uncertain =
  'I couldn’t confirm whether your order went through. Check Recent orders before ordering again.';
export class ChatError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly diagnostics?: Diagnostics,
    readonly reference?: string,
  ) {
    super(message);
  }
}

// Only the browser's pre-send check can guarantee that no request went out.
export class OfflineChatError extends ChatError {}

function errorMessage(code: string, seconds?: number) {
  switch (code) {
    case 'GEMINI_RATE_LIMITED':
      return (
        'Genie is busy. The AI service is limiting requests. ' +
        (seconds
          ? 'Try again in ' + seconds + ' seconds or search by dish name.'
          : 'Try a dish name instead.')
      );
    case 'GEMINI_QUEUE_FULL':
      return 'The queue is full. Search by dish name now or try again shortly.';
    case 'GEMINI_QUEUE_TIMEOUT':
      return 'A spot in the queue didn’t open in time. Try a dish name or check your cart.';
    case 'GEMINI_TIMEOUT':
      return 'Genie timed out. Try a simpler search.';
    case 'GEMINI_EMPTY':
      return 'The AI service returned no answer. Try rephrasing or search by dish name.';
    case 'GEMINI_REJECTED':
    case 'GEMINI_KEY_MISSING':
      return 'Genie can’t access the AI service. You can still search by dish name and check out.';
    case 'GEMINI_BILLING':
      return 'AI requests are paused on the server. You can still search by dish name and check out.';
    case 'GEMINI_NETWORK':
      return 'Genie couldn’t connect to the AI service. Try a dish name or check your cart.';
    case 'GEMINI_UNAVAILABLE':
      return 'The AI service is unavailable. You can still search by dish name and check out.';
    default:
      return 'Genie couldn’t finish. Check your cart before trying again.';
  }
}

function waitForSlot(seconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, seconds * 1000);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export async function sendChat(
  profileId: string,
  message: string,
  preview: Preview | undefined,
  signal: AbortSignal,
  progress: (turn: Turn) => void,
) {
  const replyTo = preview?.id;
  const approving = !!preview && isApproval(message);
  const lostReply = !approving
    ? interrupted
    : preview.cart.total > 2000 && !preview.second
      ? 'The first approval alone can’t place this order. Choose Review order to start again.'
      : uncertain;
  const post = async () => {
    if (offline())
      throw new OfflineChatError(
        approving
          ? 'You were offline. Nothing was sent. Choose Review order after reconnecting.'
          : 'You were offline. Nothing was sent. Reconnect and check your cart.',
      );
    return fetch('/api/genie/chat', {
      method: 'POST',
      headers: {
        Accept: 'application/x-ndjson',
        'Content-Type': 'application/json',
        'X-Profile-Id': profileId,
        ...(import.meta.env.DEV && { 'X-Genie-Debug': '1' }),
      },
      body: JSON.stringify({ message, reply_to: replyTo }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(100000)]),
    }).catch(() => {
      throw new ChatError(lostReply);
    });
  };
  let response = await post();
  const delay = Number(response.headers.get('Retry-After'));
  // Only the account guard can mark a POST as rejected before it ran.
  // Never resend an approval or an interrupted/partly executed request.
  if (
    response.status === 429 &&
    response.headers.get('X-Chat-Rejected') === 'before-turn' &&
    !replyTo &&
    !isApproval(message) &&
    Number.isInteger(delay) &&
    delay > 0 &&
    delay <= 60
  ) {
    progress({
      message,
      reply: '',
      trace: [],
      wait: { state: 'chat', until: Date.now() + delay * 1000 },
    });
    await waitForSlot(delay, signal);
    progress({ message, reply: '', trace: [] });
    response = await post();
  }
  const reference = response.headers.get('X-Request-Id') ?? undefined;
  const connectionError = () =>
    new ChatError(lostReply, undefined, undefined, reference);
  if (!response.ok) {
    if (approving && response.status >= 500) throw connectionError();
    const reason =
      response.status === 429
        ? 'Chat limit reached. Wait ' +
          (Number(response.headers.get('Retry-After')) || 60) +
          ' seconds, then ' +
          (replyTo ? 'review the cart again.' : 'try again.')
        : response.status === 409
          ? 'Chat changed. Check the latest reply before sending again.'
          : response.status >= 500
            ? 'The server couldn’t finish your request. Check your cart before trying again.'
            : 'Couldn’t send your request. Please check your session.';
    throw new ChatError(reason, response.status, undefined, reference);
  }
  if (
    !response.body ||
    !response.headers.get('content-type')?.includes('application/x-ndjson')
  )
    throw connectionError();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reply = '';
  const trace: Tool[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === 'start') continue;
        if (event.type === 'progress') {
          progress({
            message,
            reply,
            trace: [...trace],
            wait:
              event.state === 'running'
                ? undefined
                : {
                    state: event.state,
                    until: event.seconds
                      ? Date.now() + event.seconds * 1000
                      : undefined,
                  },
          });
          continue;
        }
        if (event.type === 'error') {
          throw new ChatError(
            approving
              ? lostReply
              : errorMessage(event.code, event.retry_after_seconds),
            undefined,
            event.diagnostics,
            reference,
          );
        }
        if (event.type === 'tool') {
          if (event.ok === undefined) trace.push({ name: event.name });
          else trace[trace.length - 1] = { name: event.name, ok: event.ok };
        } else if (event.type === 'text') reply += event.text;
        else if (event.type === 'done' && reply) {
          const second = event.status === 'SECOND_CONFIRMATION_REQUIRED';
          return {
            turn: {
              message,
              reply,
              trace,
              status: event.status,
              limits: event.limits as Turn['limits'],
              diagnostics: event.diagnostics as Diagnostics | undefined,
              order_id: event.order_id as string | undefined,
              can_browse: event.can_browse === true,
              can_show_more: event.can_show_more === true,
              weather_used: event.weather_used === true,
              dishes: event.dishes as Dish[] | undefined,
            },
            preview:
              (event.status === 'PREVIEW' || second) &&
              event.cart &&
              typeof event.reply_id === 'string' &&
              Date.parse(event.expires_at) > Date.now()
                ? {
                    id: event.reply_id as string,
                    cart: event.cart as Cart,
                    expires: Date.parse(event.expires_at),
                    second,
                  }
                : undefined,
          };
        } else throw connectionError();
        progress({ message, reply, trace: [...trace] });
      }
    }
  } catch (error) {
    if (error instanceof ChatError || signal.aborted) throw error;
    // A dropped connection or malformed stream cannot safely be replayed.
  } finally {
    reader.releaseLock();
  }
  throw connectionError();
}
