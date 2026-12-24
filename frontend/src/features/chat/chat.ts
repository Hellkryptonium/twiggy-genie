import { queryOptions } from '@tanstack/react-query';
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
export type Diagnostics = { calls: number; failed: number; ms: number };
export type Turn = {
  diagnostics?: Diagnostics;
  message: string;
  reply: string;
  trace: Tool[];
  status?: string;
  order_id?: string;
  dishes?: Dish[];
  can_browse?: boolean;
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
      if (!response.ok) throw new Error('History unavailable');
      const { turns } = await response.json();
      // A transcript is not authorization to answer a checkout prompt.
      return turns.map(
        ({
          message,
          reply,
          trace,
          status,
          order_id,
          dishes,
          can_browse,
        }: Turn) => ({
          message,
          reply,
          trace: trace ?? [],
          status,
          order_id,
          dishes,
          can_browse,
        }),
      );
    },
  });
}

const interrupted =
  'Connection interrupted. Check your chat and cart before sending again.';
export class ChatError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly diagnostics?: Diagnostics,
  ) {
    super(message);
  }
}

export async function sendChat(
  profileId: string,
  message: string,
  replyTo: string | undefined,
  signal: AbortSignal,
  progress: (turn: Turn) => void,
) {
  const response = await fetch('/api/genie/chat', {
    method: 'POST',
    headers: {
      Accept: 'application/x-ndjson',
      'Content-Type': 'application/json',
      'X-Profile-Id': profileId,
      ...(import.meta.env.DEV && { 'X-Genie-Debug': '1' }),
    },
    body: JSON.stringify({ message, reply_to: replyTo }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!response.ok) {
    const reason =
      response.status === 429
        ? 'Too many requests. Wait a minute before sending again.'
        : response.status === 409
          ? 'Chat changed. Check the latest reply before sending again.'
          : 'Couldn’t send your request. Please check your session.';
    throw new ChatError(reason, response.status);
  }
  if (
    !response.body ||
    !response.headers.get('content-type')?.includes('application/x-ndjson')
  )
    throw new ChatError(interrupted);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reply = '';
  const trace: Tool[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) throw new ChatError(interrupted);
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === 'start') continue;
        if (event.type === 'error') {
          const reason =
            event.code === 'GEMINI_RATE_LIMITED'
              ? 'Genie is busy. Wait 15 seconds or search for a dish by name.'
              : event.code === 'GEMINI_TIMEOUT'
                ? 'Genie timed out. Try a simpler search.'
                : 'Genie couldn’t finish. Check your cart before trying again.';
          throw new ChatError(reason, undefined, event.diagnostics);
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
              diagnostics: event.diagnostics as Diagnostics | undefined,
              order_id: event.order_id as string | undefined,
              can_browse: event.can_browse === true,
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
        } else throw new ChatError(interrupted);
        progress({ message, reply, trace: [...trace] });
      }
    }
  } finally {
    reader.releaseLock();
  }
}
