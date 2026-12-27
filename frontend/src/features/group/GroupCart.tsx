import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Copy, Minus, Plus, UsersRound } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { offline } from '../../lib/request';
import { Approval } from '../cart/Approval';
import { OrderTracker } from '../chat/OrderTracker';
import { isApproval } from '../chat/chat';
import type { ProfileSummary } from '../auth/session';
import {
  type Action,
  type Group,
  type GroupLink,
  type OpenGroup,
  type Review,
  groupRequest,
  useGroupApi,
} from './group';

const money = (amount: number) => '₹' + amount.toLocaleString('en-IN');

function Invite({ token, expires }: { token: string; expires: string }) {
  const [copied, setCopied] = useState(false);
  const link = location.origin + '/#join=' + token;
  const expiry = new Date(expires);
  if (expiry.getTime() <= Date.now())
    return <p>The invite has expired. Existing members can still order.</p>;
  return (
    <div className="space-y-2 rounded-2xl bg-[#fbf0df] p-4">
      <p className="flex items-center gap-2 font-semibold">
        <UsersRound size={18} /> Invite friends
      </p>
      <p className="text-sm">
        Anyone with the link and a profile in this city can join until{' '}
        {expiry.toLocaleTimeString('en-IN', {
          hour: 'numeric',
          minute: '2-digit',
        })}
        .
      </p>
      <div className="flex items-center gap-2">
        <input
          className="min-w-0 flex-1 rounded-lg border border-sand bg-porcelain px-2 py-2 text-sm"
          aria-label="Group invite link"
          value={link}
          readOnly
          onFocus={(e) => e.target.select()}
        />
        <Button
          variant="outline"
          onClick={async (e) => {
            const input = e.currentTarget
              .previousElementSibling as HTMLInputElement;
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            } catch {
              input.select();
            }
          }}
        >
          <Copy size={16} />
          {copied ? 'Copied' : 'Copy link'}
        </Button>
      </div>
    </div>
  );
}

type Submit = (action: Action) => void;

function Members({
  data,
  submit,
  busy,
}: {
  data: OpenGroup;
  submit: Submit;
  busy: boolean;
}) {
  return (
    <ul className="divide-y divide-sand" aria-label="Group contributions">
      {data.members.map((member, index) => (
        <li key={index} className="py-3">
          <div className="flex items-center justify-between gap-2 font-semibold">
            <span className="min-w-0 break-words">
              {member.name}
              {member.mine ? ' (you)' : ''}
            </span>
            <span>{money(member.subtotal)}</span>
          </div>
          {member.blocked && (
            <p className="text-sm text-terracotta">These items need review.</p>
          )}
          {member.items.length === 0 && (
            <p className="text-sm text-coffee/70">No items yet</p>
          )}
          {member.items.map((item) => {
            const set = (quantity: number) =>
              submit({
                action: 'set',
                dish_id: item.dish_id,
                quantity,
                previous: item.quantity,
              });
            return (
              <div key={item.dish_id} className="mt-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span>
                    {item.quantity} × {item.name}
                  </span>
                  <span>{money(item.subtotal)}</span>
                </div>
                {member.mine && (
                  <div className="mt-1 flex items-center gap-3">
                    <button
                      className="grid size-10 place-items-center rounded-full border border-sand"
                      aria-label={'Decrease ' + item.name}
                      disabled={busy || item.quantity === 1}
                      onClick={() => set(item.quantity - 1)}
                    >
                      <Minus size={16} />
                    </button>
                    {item.quantity}
                    <button
                      className="grid size-10 place-items-center rounded-full border border-sand"
                      aria-label={'Increase ' + item.name}
                      disabled={busy || item.quantity === 99}
                      onClick={() => set(item.quantity + 1)}
                    >
                      <Plus size={16} />
                    </button>
                    <button
                      className="ml-auto min-h-10 font-semibold text-terracotta"
                      aria-label={'Remove ' + item.name}
                      disabled={busy}
                      onClick={() => set(0)}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </li>
      ))}
    </ul>
  );
}

function Confirm({
  review,
  submit,
  busy,
}: {
  review: Review;
  submit: Submit;
  busy: boolean;
}) {
  const [answer, setAnswer] = useState('');
  const reply = (value: 'yes' | 'no') =>
    submit({ action: 'reply', reply_id: review.reply_id, answer: value });
  return (
    <div className="space-y-3 rounded-2xl bg-[#fbf0df] p-4">
      <h3 className="font-semibold">Review group order</h3>
      <p>
        {review.cart.restaurant_name} · {review.cart.eta_minutes} min ·{' '}
        {money(review.cart.total)}
      </p>
      <p className="text-sm">
        Delivery to your saved address. Changes require a new review.
      </p>
      <Approval
        disabled={busy}
        total={review.cart.total}
        second={review.status === 'SECOND_CONFIRMATION_REQUIRED'}
        submit={reply}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && isApproval(answer.trim())) reply('yes');
        }}
      >
        <label className="text-sm">
          Or type yes and press Enter
          <input
            className="field"
            autoComplete="off"
            disabled={busy}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
          />
        </label>
      </form>
    </div>
  );
}

export function GroupCart({
  group,
  profile,
}: {
  group: GroupLink;
  profile: ProfileSummary;
}) {
  const request = useGroupApi(profile.id);
  const path = 'shared-orders/' + group.id;
  const [review, setReview] = useState<Review & { revision: number }>();
  const [notice, setNotice] = useState('');
  const query = useQuery({
    queryKey: ['shared-order', profile.id, group.id],
    gcTime: 0,
    ...groupRequest,
    refetchOnReconnect: true,
    queryFn: ({ signal }) => request<Group>(path, undefined, signal),
    refetchInterval: (q) => (q.state.data?.status === 'OPEN' ? 5000 : false),
  });
  const data = query.data;
  const cancel = useMutation({
    mutationFn: (orderId: string) =>
      request('orders/' + orderId + '/cancel', {}),
    ...groupRequest,
    onSettled: async () => {
      await query.refetch();
    },
  });
  const change = useMutation({
    mutationFn: (body: Action) =>
      request<Review | { status: 'UPDATED' | 'PLACED' | 'DECLINED' }>(
        path,
        body,
      ),
    ...groupRequest,
    onMutate: () => {
      setNotice('');
      setReview(undefined);
    },
    onSuccess: (result) => {
      if ('reply_id' in result && data?.status === 'OPEN')
        setReview({ ...result, revision: data.revision });
      if (result.status === 'DECLINED')
        setNotice('No order placed. The group cart is unchanged.');
    },
    onSettled: async () => {
      await query.refetch();
    },
  });
  const active =
    review &&
    query.isSuccess &&
    data?.status === 'OPEN' &&
    data.checkout_ready &&
    data.revision === review.revision &&
    data.total === review.cart.total;
  useEffect(() => {
    if (!review) return;
    const clear = () => {
      setReview(undefined);
      setNotice('Review the latest group order before approving.');
    };
    if (!active) {
      clear();
      return;
    }
    const timer = setTimeout(
      clear,
      Math.max(0, Date.parse(review.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [review, active]);
  if (query.isError)
    return (
      <div className="space-y-3">
        {change.isError &&
          change.variables.action === 'reply' &&
          change.variables.answer === 'yes' && (
            <p role="alert">{change.error.message}</p>
          )}
        <p role="alert">{query.error.message}</p>
        <Button
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? 'Refreshing…' : 'Refresh group'}
        </Button>
      </div>
    );
  if (!data) return <p role="status">Loading group order…</p>;
  if (data.status !== 'OPEN')
    return (
      <section className="mx-auto max-w-lg space-y-4">
        <h1 className="font-display text-3xl font-bold">
          {data.status === 'PLACED'
            ? 'Group order placed'
            : 'Group order cancelled'}
        </h1>
        <p>Group total · {money(data.total)}</p>
        {data.order_id && (
          <OrderTracker
            orderId={data.order_id}
            cancel={{
              pending: cancel.isPending,
              run: cancel.mutate,
            }}
          />
        )}
        {cancel.isPending && <p role="status">Checking cancellation…</p>}
        {cancel.isError && data.status !== 'CANCELLED' && (
          <p role="alert">{cancel.error.message}</p>
        )}
      </section>
    );
  const busy = change.isPending;
  const submit: Submit = (body) => {
    if (busy) return;
    if (offline()) {
      setReview(undefined);
      setNotice('Check the latest total and review again. No change was sent.');
      void query.refetch();
      return;
    }
    change.mutate(body);
  };
  const mine = data.members.find((m) => m.mine);
  return (
    <>
      <p className="font-semibold text-terracotta">
        Group order · {profile.city}
      </p>
      <h1 className="mt-1 mb-6 font-display text-3xl font-bold sm:text-4xl">
        {data.restaurant}
      </h1>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_24rem]">
        <aside
          aria-label="Shared cart"
          className="min-w-0 space-y-4 rounded-3xl border border-sand bg-porcelain p-4 shadow-sm sm:p-6 lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:max-h-[94vh] lg:overflow-auto"
        >
          {data.owner && group.invite && !active && (
            <Invite token={group.invite} expires={data.invite_expires_at} />
          )}
          <h2 className="font-display text-xl font-bold">Shared cart</h2>
          <Members data={data} submit={submit} busy={busy} />
          <div
            className="flex justify-between gap-2 border-t border-sand pt-3 font-bold"
            aria-live="polite"
          >
            <span>Group total</span>
            <span>
              {money(data.total)} of {money(data.budget)}
            </span>
          </div>
          {busy && <p role="status">Checking the group order…</p>}
          {change.isError && (
            <p role="alert" className="text-terracotta">
              {change.error.message}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {!data.checkout_ready && data.total > 0 && (
            <p role="alert">
              Check the budget and each person’s items before checkout.
            </p>
          )}
          {data.owner ? (
            active && review ? (
              <Confirm
                key={review.reply_id}
                review={review}
                submit={submit}
                busy={busy}
              />
            ) : (
              <Button
                className="w-full"
                disabled={busy || !data.checkout_ready}
                onClick={() =>
                  submit({ action: 'preview', revision: data.revision })
                }
              >
                Review group order
              </Button>
            )
          ) : (
            <p className="text-sm">
              Only the organiser can approve this order.
            </p>
          )}
          <p className="text-xs text-coffee/70">Updates every 5 seconds</p>
        </aside>
        <section className="min-w-0">
          <h2 className="font-display text-xl font-bold">Your menu</h2>
          <p className="mt-1 text-sm">
            Filtered by your saved preferences. Your limit is{' '}
            {money(profile.budget)}.
          </p>
          {!data.menu.length && (
            <p className="mt-5">
              No dishes available for your current profile.
            </p>
          )}
          <ul
            aria-label="Your menu"
            className="mt-4 divide-y divide-sand rounded-3xl border border-sand bg-porcelain px-4 sm:px-6"
          >
            {data.menu.map((d) => {
              const previous =
                mine?.items.find((i) => i.dish_id === d.id)?.quantity ?? 0;
              return (
                <li
                  key={d.id}
                  className="flex items-center justify-between gap-2 py-4"
                >
                  <div>
                    <p className="font-semibold">{d.name}</p>
                    <p className="text-sm text-coffee/80">
                      {money(d.price)} · {d.veg_type}
                      {d.allergens.length
                        ? ' · ' + d.allergens.join(', ').replaceAll('_', ' ')
                        : ''}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    aria-label={'Add ' + d.name + ' · ' + money(d.price)}
                    disabled={busy || previous === 99}
                    onClick={() =>
                      submit({
                        action: 'set',
                        dish_id: d.id,
                        quantity: previous + 1,
                        previous,
                      })
                    }
                  >
                    Add
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
  );
}
