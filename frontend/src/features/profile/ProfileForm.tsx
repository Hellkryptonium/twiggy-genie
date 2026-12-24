import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { sessionQuery } from '../auth/session';
import {
  allergens,
  cities,
  diets,
  saveProfile,
  type SavedProfile,
} from './profile';

export function ProfileForm({ saved }: { saved?: SavedProfile }) {
  const client = useQueryClient();
  // Tie this form to the account that opened it, even during a session refresh.
  const [userId] = useState(
    () => client.getQueryData(sessionQuery.queryKey)?.userId,
  );
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const [budget, setBudget] = useState(saved?.budget.toString() ?? '');
  const save = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: () => saveProfile(new FormData(form.current!), userId, saved),
    onSuccess: async (result) => {
      if (result === 'signed-out') {
        await client.cancelQueries({ queryKey: sessionQuery.queryKey });
        client.setQueryData(sessionQuery.queryKey, null);
        return;
      }
      await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      if (saved && result === 'saved')
        await navigate({ to: '/', replace: true });
    },
  });

  return (
    <form
      ref={form}
      method="post"
      className="mx-auto w-full max-w-xl space-y-4 sm:space-y-5"
      aria-busy={save.isPending}
      inert={save.isPending}
      onChange={() => {
        if (save.isError) save.reset();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[2fr_3fr]">
        <div>
          <label htmlFor="city" className="text-sm font-semibold">
            City
          </label>
          <select
            id="city"
            name="city"
            className="field"
            defaultValue={saved?.city ?? ''}
            required
            autoComplete="address-level2"
          >
            <option value="" disabled>
              Choose city
            </option>
            {cities.map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="address" className="text-sm font-semibold">
            Delivery address
          </label>
          <input
            id="address"
            name="address"
            className="field"
            placeholder="Flat, street and locality"
            defaultValue={saved?.address}
            autoComplete="street-address"
            maxLength={500}
            required
          />
        </div>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Diet</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {diets.map(({ value, label, icon: Icon }) => (
            <label
              key={value}
              className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-sand bg-porcelain px-2 py-3 text-sm font-semibold hover:border-leaf has-checked:border-leaf has-checked:bg-[#eef1df] has-checked:text-leaf has-checked:ring-1 has-checked:ring-leaf has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-leaf sm:flex-col"
            >
              <input
                type="radio"
                className="sr-only"
                name="diet"
                value={value}
                defaultChecked={saved?.diet === value}
                required
              />
              <Icon size={21} strokeWidth={1.8} aria-hidden />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold">Allergens to avoid</legend>
        <p className="mt-1 mb-2 text-sm text-coffee/75">
          Select all that apply, or leave blank for none.
        </p>
        <div className="grid grid-cols-2 gap-2 min-[360px]:grid-cols-3 sm:grid-cols-4">
          {Object.entries(allergens).map(([value, label]) => (
            <label
              key={value}
              className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-sand bg-porcelain px-2 text-sm font-medium hover:border-terracotta has-checked:border-terracotta has-checked:bg-[#fff0e6] sm:gap-2 sm:px-4"
            >
              <input
                type="checkbox"
                name="allergens"
                value={value}
                defaultChecked={saved?.allergens.some((key) => key === value)}
                className="size-4 accent-terracotta"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="budget" className="text-sm font-semibold">
          Default budget per order
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="relative min-w-32 flex-1">
            <span className="absolute top-3 left-4" aria-hidden>
              ₹
            </span>
            <input
              type="number"
              id="budget"
              name="budget"
              inputMode="numeric"
              required
              min={1}
              max={2147483647}
              step={1}
              className="field mt-0 pl-9"
              placeholder="Amount"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            {['300', '500', '1000'].map((amount) => (
              <Button
                key={amount}
                variant="outline"
                className="aria-pressed:border-terracotta aria-pressed:bg-[#fff0e6] aria-pressed:text-terracotta"
                aria-pressed={budget === amount}
                onClick={() => setBudget(amount)}
              >
                ₹{amount}
              </Button>
            ))}
          </div>
        </div>
      </div>
      {save.isError && (
        <p role="alert" className="text-sm font-medium text-terracotta">
          {save.error.message}
        </p>
      )}
      <div className="flex gap-3">
        {saved && (
          <Link
            to="/"
            className="inline-flex h-12 items-center rounded-full border border-[#d3aa80] px-5 font-semibold hover:bg-[#f8ecda]"
          >
            Cancel
          </Link>
        )}
        <Button
          type="submit"
          className="h-12 flex-1 text-base"
          disabled={save.isPending}
        >
          {save.isPending
            ? 'Saving…'
            : saved
              ? 'Save changes'
              : 'Save and continue'}
          <ArrowRight size={18} aria-hidden />
        </Button>
      </div>
    </form>
  );
}
