import {
  Check,
  CircleAlert,
  LoaderCircle,
  Plus,
  ShieldCheck,
  Square,
  Volume2,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import cloche from '../../assets/cloche.svg';
import { Button } from '../../components/ui/Button';
import { Approval } from '../cart/Approval';
import { RequestDraft } from '../welcome/RequestDraft';
import { ChatError, type Diagnostics, type Turn } from './chat';
import { DishCards } from './DishCards';
import { OrderTracker } from './OrderTracker';
import type { useChat } from './useChat';
import { useVoice } from './useVoice';

function isPreview(turn: Turn) {
  return (
    turn.status === 'PREVIEW' || turn.status === 'SECOND_CONFIRMATION_REQUIRED'
  );
}

const labels: Record<string, string> = {
  search_restaurants: 'Search restaurants',
  get_menu: 'Read menu',
  view_cart: 'Check cart',
  add_to_cart: 'Add to cart',
  update_cart_item: 'Update cart',
  remove_from_cart: 'Remove from cart',
  preview_order: 'Preview order',
  place_order: 'Submit approval',
};

function WaitStatus({ wait }: { wait: NonNullable<Turn['wait']> }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!wait.until) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [wait.until]);
  const remaining = wait.until ? Math.ceil((wait.until - now) / 1000) : 0;
  const label = {
    minute: 'Minute limit reached. Waiting for the next AI slot.',
    provider: 'The AI service asked us to pause. Retrying automatically.',
    capacity: 'Genie is helping other shoppers. Your request is queued.',
    retry: 'The AI service didn’t respond. Retrying once.',
    chat: 'Chat limit reached. I’ll send your message when it resets.',
  }[wait.state];
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-coffee">
      <LoaderCircle
        size={16}
        aria-hidden
        className="shrink-0 motion-safe:animate-spin"
      />
      <span>
        {label}{' '}
        {remaining > 0 && (
          <span aria-live="off" className="font-semibold tabular-nums">
            {remaining}s
          </span>
        )}
      </span>
    </p>
  );
}

function Usage({ data, error }: { data?: Diagnostics; error?: boolean }) {
  if (!import.meta.env.DEV || !data) return null;
  const { calls, failed, ms } = data;
  return (
    <p className="mt-1 text-xs tabular-nums text-coffee/70">
      {calls ? 'Gemini' : error ? 'No model request' : 'Direct'} · {calls} model
      call{calls === 1 ? '' : 's'}
      {failed > 0 && ` · ${failed} failed`} · {ms} ms
    </p>
  );
}

function Exchange({
  turn,
  names,
  onAdd,
  voice,
  reveal,
  disabled = true,
}: {
  turn: Turn;
  names: Map<string, string>;
  onAdd?: (message: string) => void;
  voice?: ReturnType<typeof useVoice>;
  reveal?: boolean;
  disabled?: boolean;
}) {
  const playing = voice?.speaking === turn;
  const playback = voice?.canPlay && turn.reply && (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-terracotta enabled:hover:underline disabled:opacity-50"
        disabled={disabled || voice.listening}
        onClick={() => (playing ? voice.stop() : voice.play(turn))}
      >
        {playing ? (
          <Square size={16} aria-hidden />
        ) : (
          <Volume2 size={16} aria-hidden />
        )}
        {playing ? 'Stop' : 'Listen'}
      </button>
      {voice.playbackError === turn && (
        <span role="status" className="text-sm text-coffee/75">
          Playback unavailable. The reply is still on screen.
        </span>
      )}
    </div>
  );
  return (
    <article className="space-y-3">
      <p className="ml-auto w-fit max-w-[88%] rounded-3xl rounded-br-md bg-[#f5e3ca] px-4 py-3 whitespace-pre-wrap">
        {turn.message.replace(
          /^(Add|Set|Remove) (D\d{4})(?= to \d+$|$)/,
          (_, action, id) => action + ' ' + (names.get(id) ?? id),
        )}
      </p>
      <div className="flex items-start gap-3">
        <img src={cloche} alt="Genie" className="mt-1 w-7 shrink-0" />
        <div
          data-reply
          className={`min-w-0 grow space-y-2 ${reveal ? 'reply-arrival' : ''}`}
        >
          {(turn.trace.length > 0 || (!!turn.dishes?.length && playback)) && (
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              {turn.trace.length > 0 && (
                <ul
                  aria-label="MCP activity"
                  className="flex flex-wrap gap-1.5"
                >
                  {turn.trace.map(({ name, ok }, i) => {
                    const Icon =
                      ok === undefined
                        ? LoaderCircle
                        : ok
                          ? Check
                          : CircleAlert;
                    return (
                      <li
                        key={i}
                        title={name}
                        className={`inline-flex items-center gap-1.5 rounded-full border border-sand bg-porcelain px-2.5 py-1 text-xs font-semibold ${ok === false ? 'text-terracotta' : 'text-leaf'}`}
                      >
                        <Icon
                          size={14}
                          aria-hidden
                          className={
                            ok === undefined ? 'motion-safe:animate-spin' : ''
                          }
                        />
                        {labels[name] ?? name}
                        <span className={ok === false ? '' : 'sr-only'}>
                          {ok === undefined
                            ? 'Running'
                            : ok
                              ? 'Done'
                              : 'Failed'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!!turn.dishes?.length && playback}
            </div>
          )}
          {turn.wait ? (
            <WaitStatus wait={turn.wait} />
          ) : turn.dishes?.length ? (
            <>
              {turn.status === 'CLARIFY' && <p>{turn.reply.split('\n')[0]}</p>}
              {turn.status === 'MATCHES' &&
                turn.reply.split('\n').length > turn.dishes.length && (
                  <p>{turn.reply.split('\n')[0]}</p>
                )}
              <DishCards
                dishes={turn.dishes}
                limits={turn.status === 'MATCHES' ? turn.limits : undefined}
                onAdd={turn.status === 'CLARIFY' ? undefined : onAdd}
                disabled={disabled}
              />
              {turn.weather_used && (
                <a
                  href="https://open-meteo.com/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-xs text-coffee/75 underline underline-offset-2"
                >
                  Weather by Open-Meteo
                </a>
              )}
              {turn.status === 'CLARIFY' && onAdd && (
                <Button disabled={disabled} onClick={() => onAdd('first one')}>
                  Replace item
                </Button>
              )}
            </>
          ) : turn.status === 'MATCHES' ? (
            <ol className="list-decimal space-y-2 pl-5 leading-relaxed marker:font-semibold marker:text-terracotta">
              {turn.reply.split('\n').map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ol>
          ) : (
            <p className="leading-relaxed whitespace-pre-wrap">
              {turn.reply || 'Working on your request…'}
            </p>
          )}
          {turn.can_show_more && onAdd && (
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => onAdd('Show more')}
            >
              Show more
            </Button>
          )}
          {turn.status === 'PLACED' && turn.order_id && (
            <OrderTracker key={turn.order_id} orderId={turn.order_id} />
          )}
          {!turn.dishes?.length && playback}
          <Usage data={turn.diagnostics} />
          {turn.can_browse && onAdd && (
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => onAdd('Show alternatives')}
            >
              Show alternatives
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

export function ChatPanel({
  chat,
  children,
}: {
  chat: ReturnType<typeof useChat>;
  children: ReactNode;
}) {
  const { history, turns, live, send, active, submit, disabled, busy } = chat;
  const voice = useVoice(disabled);
  const [confirmClear, setConfirmClear] = useState(false);
  const { speaking, stop } = voice;
  useEffect(() => {
    if (speaking && isPreview(speaking) && !active) stop();
  }, [speaking, active, stop]);
  const log = useRef<HTMLDivElement>(null);
  const empty = !turns.length && !live;
  const last = turns.at(-1);
  const names = new Map<string, string>();
  for (const turn of turns)
    for (const dish of turn.dishes ?? []) names.set(dish.id, dish.name);
  for (const item of chat.cart.data?.items ?? [])
    names.set(item.dish_id, item.name);
  useEffect(() => {
    const view = log.current;
    if (!view) return;
    // Start with the first suggestion even when the list is taller than the panel.
    if (!live && last?.dishes?.length) {
      const list = view.querySelector<HTMLElement>(
        last.status === 'CLARIFY' || last.dishes.length === 1
          ? 'article:last-of-type'
          : 'article:last-of-type [data-reply]',
      );
      if (list) {
        view.scrollTop +=
          list.getBoundingClientRect().top -
          view.getBoundingClientRect().top -
          8;
        return;
      }
    }
    view.scrollTop = view.scrollHeight;
  }, [last, live, active]);
  return (
    <>
      {empty ? (
        children
      ) : (
        <div className="mb-4 w-full text-left">
          <div className="flex flex-wrap items-center justify-between gap-x-2 border-b border-sand pb-1">
            <h1 className="font-display text-2xl font-bold tracking-tight">
              <span className="max-sm:sr-only">Chat with </span>
              <em className="text-terracotta">Genie</em>
            </h1>
            <div className="flex items-center gap-3 sm:gap-4">
              <Button
                variant="outline"
                title="Reset chat filters and keep your messages and cart"
                disabled={disabled || voice.listening}
                onClick={() => {
                  stop();
                  setConfirmClear(false);
                  submit('New chat');
                }}
              >
                <Plus size={16} aria-hidden />
                New chat
              </Button>
              <button
                type="button"
                className="min-h-11 text-sm font-semibold text-terracotta hover:underline disabled:opacity-55"
                disabled={disabled || voice.listening}
                aria-expanded={confirmClear}
                onClick={() => setConfirmClear(!confirmClear)}
              >
                Clear chat
              </button>
            </div>
          </div>
          {confirmClear && (
            <div className="mt-2 rounded-xl border border-sand bg-porcelain p-3 text-sm">
              <p>
                Delete your messages and reset chat preferences? Your cart,
                saved profile and orders will stay. You’ll need to review your
                cart again.
              </p>
              <div className="mt-2 flex gap-2">
                <Button
                  disabled={disabled}
                  onClick={() => {
                    stop();
                    setConfirmClear(false);
                    chat.clear.mutate();
                  }}
                >
                  Delete messages
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setConfirmClear(false)}
                >
                  Keep chat
                </Button>
              </div>
            </div>
          )}
          {chat.clear.isError && (
            <p role="alert">
              Couldn’t confirm the chat was cleared. Check your connection and
              refresh.
            </p>
          )}
          <div
            role="log"
            aria-label="Conversation"
            ref={log}
            className="h-[clamp(16rem,45dvh,36rem)] space-y-6 overflow-y-auto py-4 pr-2 [overflow-wrap:anywhere] sm:h-[clamp(16rem,49dvh,36rem)]"
          >
            {turns.map((turn, i) => (
              <Exchange
                key={i}
                turn={turn}
                reveal={
                  turn === last &&
                  !!send.data &&
                  ['MATCHES', 'CHAT', 'CLARIFY'].includes(turn.status ?? '')
                }
                names={names}
                voice={
                  !isPreview(turn) || (turn === last && active)
                    ? voice
                    : undefined
                }
                onAdd={turn === last ? submit : undefined}
                disabled={disabled}
              />
            ))}
            {live && <Exchange turn={live} names={names} />}
            {!live && active && (
              <div className="ml-10">
                <Approval
                  total={active.cart.total}
                  second={active.second}
                  disabled={disabled}
                  submit={submit}
                />
              </div>
            )}
            {!live && !active && last && isPreview(last) && (
              <p className="text-sm text-terracotta">
                Past preview. Choose Review order to check the latest cart.
              </p>
            )}
          </div>
        </div>
      )}
      {history.isPending && (
        <p role="status" className="mb-3">
          Loading chat…
        </p>
      )}
      {history.isError && (
        <p role="alert" className="mb-3">
          {history.error instanceof ChatError
            ? history.error.message
            : 'Couldn’t load chat.'}{' '}
          <button
            type="button"
            className="text-terracotta underline"
            onClick={() => void history.refetch()}
          >
            Reload chat
          </button>
        </p>
      )}
      {send.isError && (
        <div
          role="alert"
          className="mb-3 w-full rounded-xl bg-[#fbf0df] p-3 text-sm text-terracotta"
        >
          <p className="line-clamp-2 font-medium [overflow-wrap:anywhere]">
            {send.variables}
          </p>
          {send.error instanceof ChatError
            ? send.error.message
            : 'Connection interrupted. Check your chat and cart before sending again.'}
          {send.error instanceof ChatError && (
            <>
              {send.error.reference && (
                <p className="mt-1 text-xs">Reference {send.error.reference}</p>
              )}
              <Usage data={send.error.diagnostics} error />
            </>
          )}
        </div>
      )}
      <RequestDraft
        voice={voice}
        busy={busy}
        disabled={!history.isSuccess}
        showIdeas={empty}
        onSend={submit}
      />
      <p className="mt-4 flex items-center justify-center gap-2 text-sm text-coffee/75">
        <ShieldCheck size={18} aria-hidden className="shrink-0" />
        Genie asks before placing an order.
      </p>
    </>
  );
}
