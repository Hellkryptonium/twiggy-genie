import { Clock3, Flame, Plus, Star } from 'lucide-react';
import { allergens } from '../profile/profile';
import type { Dish } from './chat';

export function DishCards({
  dishes,
  onAdd,
  disabled,
}: {
  dishes: Dish[];
  onAdd?: (message: string) => void;
  disabled: boolean;
}) {
  return (
    <ol aria-label="Dish suggestions" className="space-y-2.5">
      {dishes.map((dish, index) => {
        const count = dish.quantity ?? 1;
        const veg = dish.veg_type === 'veg';
        return (
          <li
            key={dish.id}
            className="relative rounded-2xl border border-sand bg-porcelain px-3 py-2.5 shadow-[0_3px_8px_#75460c08] sm:px-4"
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-display text-lg font-bold leading-tight">
                <span className="text-terracotta">{index + 1}. </span>
                {count > 1 && count + ' × '}
                {dish.name}
              </h2>
              <span className="shrink-0 whitespace-nowrap font-bold">
                ₹{(dish.price * count).toLocaleString('en-IN')}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-coffee/80 sm:pr-24">
              {dish.restaurant_name}
              {count > 1 && ' · ₹' + dish.price + ' each'}
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 sm:pr-24">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold">
                <span className={veg ? 'text-leaf' : 'text-terracotta'}>
                  {veg
                    ? dish.jain_friendly
                      ? 'Jain-friendly'
                      : 'Veg'
                    : dish.veg_type === 'egg'
                      ? 'Egg'
                      : 'Non-veg'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Star
                    size={13}
                    className="fill-[#efba50] text-[#945600]"
                    aria-label="Rating"
                  />
                  {dish.rating.toFixed(1)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock3 size={13} aria-hidden />
                  {dish.eta_minutes} min
                </span>
                <span className="inline-flex items-center gap-1">
                  <Flame
                    size={14}
                    className="text-terracotta"
                    aria-label="Spice level"
                  />
                  {dish.spice_level}/5
                </span>
              </div>
              {onAdd && (
                <button
                  type="button"
                  aria-label={`Add ${count} × ${dish.name} from ${dish.restaurant_name}`}
                  disabled={disabled}
                  onClick={() => onAdd('Add ' + dish.id)}
                  className="my-1 inline-flex min-h-10 items-center gap-1 rounded-full border border-terracotta bg-cream px-3 text-sm font-bold text-terracotta enabled:hover:bg-[#f8ecda] disabled:opacity-50 sm:absolute sm:right-4 sm:top-9 sm:my-0"
                >
                  <Plus size={15} aria-hidden /> Add{count > 1 && ' ' + count}
                </button>
              )}
            </div>
            {!!dish.allergens.length && (
              <p className="mt-1 text-xs text-coffee/80">
                Contains {dish.allergens.map((a) => allergens[a]).join(', ')}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
