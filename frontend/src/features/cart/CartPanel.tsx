import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  Clock3,
  RefreshCw,
  ShoppingBag,
  ShoppingBasket,
} from 'lucide-react';
import { useState } from 'react';
import { cartQuery, type Cart } from './cart';

const price = (amount: number) => '₹' + amount.toLocaleString('en-IN');

export function CartPanel({ profileId }: { profileId: string }) {
  const [expanded, setExpanded] = useState(false);
  const query = useQuery(cartQuery(profileId));
  const cart = query.isSuccess ? query.data : null;
  const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0);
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
          className="flex min-h-12 grow items-center gap-2 text-sm font-semibold lg:hidden"
        >
          <span className="mr-auto">Your cart{count ? ` · ${count}` : ''}</span>
          {blocked && <span className="text-terracotta">Review</span>}
          {cart && !expanded && !blocked && <span>{price(cart.total)}</span>}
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
          Couldn’t load your cart.{' '}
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
        {cart && <CartContents cart={cart} />}
      </div>
    </section>
  );
}

function CartContents({ cart }: { cart: Cart }) {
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
        <p>Added dishes will appear here.</p>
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
              <span className="font-medium">{price(item.subtotal)}</span>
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
      {cart.checkout_ready ? (
        <p className="mt-2 flex items-center gap-2 text-leaf">
          <Clock3 size={16} aria-hidden /> Estimated delivery in{' '}
          {cart.eta_minutes} min
        </p>
      ) : (
        <p className="mt-2 font-semibold text-terracotta">
          {cart.total > cart.budget
            ? `${price(cart.total - cart.budget)} over budget`
            : 'Review your cart before checkout'}
        </p>
      )}
    </div>
  );
}
