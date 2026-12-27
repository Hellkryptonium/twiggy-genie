import type { UseQueryResult } from '@tanstack/react-query';
import {
  ChevronDown,
  Clock3,
  Minus,
  Plus,
  Trash2,
  RefreshCw,
  ShoppingBag,
  ShoppingBasket,
} from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import type { Preview } from '../chat/chat';
import { Approval } from './Approval';
import { RequestError } from '../../lib/request';
import type { Cart } from './cart';

const price = (amount: number) => '₹' + amount.toLocaleString('en-IN');

function Balance({ left }: { left: number }) {
  return (
    <span className={left < 0 ? 'text-terracotta' : 'text-leaf'}>
      {price(Math.abs(left))} {left < 0 ? 'over budget' : 'left'}
    </span>
  );
}

type Actions = {
  disabled: boolean;
  approval?: Preview;
  onSend: (message: string) => void;
};

export function CartPanel({
  query,
  chatMax,
  historyReady,
  approval,
  disabled,
  onSend,
}: Actions & {
  query: UseQueryResult<Cart>;
  chatMax?: number;
  historyReady: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const cart = query.isSuccess ? query.data : null;
  const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0);
  // Don't show the full profile allowance while the chat limit is loading.
  const budget =
    cart && historyReady
      ? Math.max(0, Math.min(cart.budget, chatMax ?? cart.budget))
      : undefined;
  const blocked = cart && cart.items.length > 0 && !cart.checkout_ready;
  return (
    <section
      aria-label="Your cart"
      className="-order-1 rounded-3xl border border-sand bg-porcelain px-5 shadow-[0_4px_12px_#75460c08] sm:px-6"
    >
      <div className="flex items-center gap-3 py-1 lg:py-3">
        <ShoppingBag
          size={21}
          className="shrink-0 text-terracotta"
          aria-hidden
        />
        <h2 className="hidden grow font-display text-xl font-bold tracking-tight lg:block">
          Your cart
        </h2>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="cart-details"
          onClick={() => setExpanded(!expanded)}
          className="flex min-h-12 min-w-0 grow items-center gap-2 text-sm font-semibold lg:hidden"
        >
          <span className="mr-auto">Your cart{count ? ` · ${count}` : ''}</span>
          {cart && !expanded && (
            <span className="flex flex-col text-right text-xs tabular-nums">
              {blocked ? (
                <span className="text-terracotta">Review</span>
              ) : (
                price(cart.total)
              )}
              {budget !== undefined && <Balance left={budget - cart.total} />}
            </span>
          )}
          <ChevronDown
            size={18}
            aria-hidden
            className={expanded ? 'rotate-180' : ''}
          />
        </button>
        <button
          type="button"
          aria-label="Refresh cart"
          title="Refresh cart"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
          className="-mr-3 flex size-11 shrink-0 items-center justify-center rounded-full text-coffee/75 hover:bg-cream"
        >
          <RefreshCw
            size={17}
            aria-hidden
            className={query.isFetching ? 'motion-safe:animate-spin' : ''}
          />
        </button>
      </div>
      {query.isPending && (
        <p role="status" className="pb-5 text-sm">
          Loading your cart…
        </p>
      )}
      {query.isError && (
        <p role="alert" className="pb-4 text-sm">
          {query.error instanceof RequestError
            ? query.error.message
            : 'Couldn’t load your cart.'}{' '}
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="font-semibold text-terracotta underline"
          >
            Try again
          </button>
        </p>
      )}
      <div id="cart-details" className={expanded ? '' : 'hidden lg:block'}>
        {cart && (
          <CartContents
            cart={cart}
            budget={budget}
            approval={approval}
            disabled={disabled || query.isFetching}
            onSend={onSend}
          />
        )}
      </div>
    </section>
  );
}

function CartContents({
  cart,
  budget,
  disabled,
  approval,
  onSend,
}: Actions & { cart: Cart; budget?: number }) {
  const summary = budget !== undefined && (
    <p className="mt-1 flex w-full flex-wrap justify-between gap-x-2 font-semibold tabular-nums">
      <span>
        {budget < cart.budget ? 'Chat limit' : 'Budget'} {price(budget)}
      </span>
      <Balance left={budget - cart.total} />
    </p>
  );
  if (!cart.items.length)
    return (
      <div className="flex flex-col items-center gap-2 border-t border-dashed border-sand py-7 text-center text-sm text-coffee/75">
        <ShoppingBasket
          size={44}
          strokeWidth={1.4}
          aria-hidden
          className="mb-1 text-[#a26538]"
        />
        <p className="text-base font-semibold text-coffee">
          Your cart is empty
        </p>
        {summary}
      </div>
    );
  return (
    <div className="border-t border-dashed border-sand pt-4 pb-5 text-sm">
      <p className="font-semibold text-leaf">{cart.restaurant_name}</p>
      <ul className="my-4 max-h-[40dvh] space-y-3 overflow-y-auto">
        {cart.items.map((item) => (
          <li key={item.dish_id}>
            <div className="flex justify-between gap-3">
              <span>
                {item.quantity} × {item.name}
              </span>
              <span className="shrink-0 whitespace-nowrap font-medium">
                {price(item.subtotal)}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <div className="flex items-center rounded-full border border-sand bg-cream font-semibold">
                <button
                  type="button"
                  className="grid size-10 place-items-center text-terracotta disabled:opacity-40"
                  aria-label={'Decrease ' + item.name}
                  disabled={disabled || item.quantity <= 1}
                  onClick={() =>
                    onSend(`Set ${item.dish_id} to ${item.quantity - 1}`)
                  }
                >
                  <Minus size={16} />
                </button>
                <span className="min-w-5 text-center">{item.quantity}</span>
                <button
                  type="button"
                  className="grid size-10 place-items-center text-terracotta disabled:opacity-40"
                  aria-label={'Increase ' + item.name}
                  disabled={
                    disabled ||
                    !!item.restriction ||
                    item.quantity >= 99 ||
                    budget === undefined ||
                    cart.total + item.subtotal / item.quantity > budget
                  }
                  onClick={() =>
                    onSend(`Set ${item.dish_id} to ${item.quantity + 1}`)
                  }
                >
                  <Plus size={16} />
                </button>
              </div>
              <button
                type="button"
                disabled={disabled}
                aria-label={'Remove ' + item.name}
                onClick={() => onSend('Remove ' + item.dish_id)}
                className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-terracotta disabled:opacity-50"
              >
                <Trash2 size={15} />
                Remove
              </button>
            </div>
            {item.restriction && (
              <p className="mt-1 text-terracotta">
                {item.restriction.replaceAll('_', ' ')}
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t border-dashed border-sand pt-4 text-lg font-bold">
        Total <span>{price(cart.total)}</span>
      </p>
      {summary}
      {cart.checkout_ready && budget !== undefined && cart.total <= budget ? (
        <>
          <p className="mt-2 flex items-center gap-2 text-leaf">
            <Clock3 size={16} aria-hidden /> Estimated delivery in{' '}
            {cart.eta_minutes} min
          </p>
          {approval ? (
            <div className="mt-3">
              <Approval
                inCart
                total={approval.cart.total}
                second={approval.second}
                disabled={disabled}
                submit={onSend}
              />
            </div>
          ) : (
            <Button
              className="mt-4 w-full"
              disabled={disabled}
              onClick={() => onSend('checkout')}
            >
              Review order
            </Button>
          )}
        </>
      ) : budget !== undefined && cart.total <= budget ? (
        <p className="mt-2 font-semibold text-terracotta">
          Review your cart before checkout
        </p>
      ) : null}
    </div>
  );
}
