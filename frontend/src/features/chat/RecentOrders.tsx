import { useQuery } from '@tanstack/react-query';
import { ChevronDown, History } from 'lucide-react';
import { useState } from 'react';
import { RequestError } from '../../lib/request';
import { sessionQuery } from '../auth/session';
import { OrderTracker, stages, type Stage } from './OrderTracker';

type Receipt = {
  order_id: string;
  placed_at: string;
  restaurant_name: string;
  group: boolean;
  status: Stage;
  items: { name: string; quantity: number; subtotal: number }[];
  total: number;
};

const placed = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});
const failed = 'Couldn’t load recent orders.';

export function RecentOrders({ profileId }: { profileId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-label="Recent orders"
      className="rounded-3xl border border-sand bg-porcelain px-5 sm:px-6"
    >
      <h2>
        <button
          type="button"
          aria-expanded={open}
          className="flex min-h-14 w-full items-center gap-3 font-display text-xl font-bold tracking-tight"
          onClick={() => setOpen(!open)}
        >
          <History size={20} aria-hidden className="text-terracotta" />
          Recent orders
          <ChevronDown
            size={18}
            aria-hidden
            className={open ? 'ml-auto rotate-180' : 'ml-auto'}
          />
        </button>
      </h2>
      {open && <Receipts profileId={profileId} />}
    </section>
  );
}

function Receipts({ profileId }: { profileId: string }) {
  const [tracking, setTracking] = useState<string>();
  const query = useQuery({
    queryKey: ['recent-orders', profileId],
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    queryFn: async ({ signal, client }): Promise<Receipt[]> => {
      const response = await fetch('/api/orders', {
        headers: { 'X-Profile-Id': profileId },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if ([401, 404, 409].includes(response.status))
        await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      if (!response.ok) throw new RequestError(failed, response);
      const { orders } = await response.json();
      if (
        !Array.isArray(orders) ||
        orders.some(
          (order) =>
            typeof order.order_id !== 'string' ||
            typeof order.restaurant_name !== 'string' ||
            !Number.isFinite(order.total) ||
            !Object.hasOwn(stages, order.status) ||
            !Array.isArray(order.items) ||
            order.items.some(
              (item: Receipt['items'][number]) =>
                typeof item.name !== 'string' ||
                !Number.isInteger(item.quantity) ||
                !Number.isFinite(item.subtotal),
            ) ||
            !Number.isFinite(Date.parse(order.placed_at)),
        )
      )
        throw new RequestError(failed, response);
      return orders;
    },
  });

  return (
    <div className="pb-3 text-sm">
      {query.isError ? (
        <p role="alert">
          {query.error instanceof RequestError ? query.error.message : failed}
        </p>
      ) : query.isPending ? (
        <p role="status">Loading recent orders…</p>
      ) : !query.data.length ? (
        <p>Your recent orders will appear here after checkout.</p>
      ) : (
        <ol className="max-h-[45svh] overflow-y-auto">
          {query.data.map((order) => {
            const active =
              order.status !== 'DELIVERED' && order.status !== 'CANCELLED';
            return (
              <li
                key={order.order_id}
                className="space-y-2 border-t border-sand py-3"
              >
                <div className="flex justify-between gap-2 font-bold">
                  <h3>{order.restaurant_name}</h3>
                  <span>₹{order.total.toLocaleString('en-IN')}</span>
                </div>
                <p className="text-xs text-coffee/75">
                  {order.group && <strong>Group order · </strong>}
                  <time dateTime={order.placed_at}>
                    {placed.format(new Date(order.placed_at))} IST
                  </time>
                </p>
                {order.items.map((item, i) => (
                  <p key={i} className="flex justify-between gap-2">
                    <span>
                      {item.quantity} × {item.name}
                    </span>
                    {order.items.length > 1 && (
                      <span>₹{item.subtotal.toLocaleString('en-IN')}</span>
                    )}
                  </p>
                ))}
                {active && tracking === order.order_id ? (
                  <OrderTracker orderId={order.order_id} />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
                    <span>
                      {stages[order.status][0]} · #{order.order_id.slice(0, 8)}
                    </span>
                    {active && (
                      <button
                        type="button"
                        className="min-h-11 font-semibold text-terracotta underline"
                        onClick={() => setTracking(order.order_id)}
                      >
                        Track order
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {!query.isPending && (
        <button
          type="button"
          className="min-h-11 font-semibold text-terracotta underline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching
            ? 'Refreshing…'
            : query.isError
              ? 'Retry'
              : 'Refresh'}
        </button>
      )}
    </div>
  );
}
