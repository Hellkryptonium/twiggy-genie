import {
  CheckCircle2,
  ChefHat,
  CircleX,
  CookingPot,
  Bike,
  Receipt,
} from 'lucide-react';
import { useEffect, useState } from 'react';

export const stages = {
  PLACED: ['Order placed', Receipt],
  ACCEPTED: ['Restaurant accepted', ChefHat],
  PREPARING: ['Preparing your food', CookingPot],
  OUT_FOR_DELIVERY: ['Out for delivery', Bike],
  DELIVERED: ['Delivered', CheckCircle2],
  CANCELLED: ['Order cancelled', CircleX],
} as const;
export type Stage = keyof typeof stages;
const steps = Object.keys(stages).filter((key) => key !== 'CANCELLED');

export function OrderTracker({
  orderId,
  cancel,
}: {
  orderId: string;
  cancel?: { pending: boolean; run: (orderId: string) => void };
}) {
  const [stage, setStage] = useState<Stage>();
  const [connection, setConnection] = useState<
    'connecting' | 'live' | 'retrying' | 'closed'
  >('connecting');
  const [attempt, setAttempt] = useState(0);
  const finished = stage === 'DELIVERED' || stage === 'CANCELLED';

  useEffect(() => {
    if (finished) return;
    const source = new EventSource(
      '/api/orders/' + encodeURIComponent(orderId) + '/events',
    );
    source.onmessage = ({ data }) => {
      let event: { order_id?: string; status?: Stage };
      try {
        event = JSON.parse(data);
      } catch {
        source.close();
        setConnection('closed');
        return;
      }
      if (event?.order_id !== orderId) return;
      if (
        typeof event.status !== 'string' ||
        !Object.hasOwn(stages, event.status)
      ) {
        source.close();
        setConnection('closed');
        return;
      }
      setStage(event.status);
      setConnection('live');
      if (event.status === 'DELIVERED' || event.status === 'CANCELLED')
        source.close();
    };
    // Native EventSource retries a dropped stream. A rejected handshake
    // closes it permanently, so offer a fresh connection in that case.
    source.onerror = () =>
      setConnection(
        source.readyState === EventSource.CLOSED ? 'closed' : 'retrying',
      );
    return () => source.close();
  }, [orderId, attempt, finished]);

  const [label, Icon] = stage
    ? stages[stage]
    : (['Checking your order', Receipt] as const);
  const cancelled = stage === 'CANCELLED';
  return (
    <div className="rounded-2xl border border-sand bg-porcelain px-4 py-3">
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 text-sm"
      >
        <span className="inline-flex items-center gap-2 font-bold">
          <Icon
            size={18}
            aria-hidden
            className={cancelled ? 'text-terracotta' : 'text-leaf'}
          />
          {label}
        </span>
        {!finished && connection === 'live' && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-leaf">
            <span className="size-1.5 rounded-full bg-leaf" /> Live
          </span>
        )}
        {!finished && connection === 'retrying' && <span>Reconnecting…</span>}
        {!finished && connection === 'closed' && (
          <button
            type="button"
            className="font-semibold text-terracotta underline"
            onClick={() => {
              setConnection('connecting');
              setAttempt((n) => n + 1);
            }}
          >
            Retry tracking
          </button>
        )}
      </div>
      {!cancelled && (
        <div className="mt-3 flex gap-1" aria-hidden>
          {steps.map((step, i) => (
            <span
              key={step}
              className={`h-1.5 flex-1 rounded-full ${stage && i <= steps.indexOf(stage) ? 'bg-leaf' : 'bg-sand'}`}
            />
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-coffee/75">
        Simulated delivery · #{orderId.slice(0, 8)}
      </p>
      {cancel && (stage === 'PLACED' || stage === 'ACCEPTED') && (
        <button
          disabled={cancel.pending}
          onClick={() => cancel.run(orderId)}
          className="mt-2 min-h-10 text-sm font-semibold text-terracotta underline"
        >
          Cancel group order
        </button>
      )}
    </div>
  );
}
