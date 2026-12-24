import { Link } from '@tanstack/react-router';
import { Wallet, Pencil, ShieldCheck } from 'lucide-react';
import type { ProfileSummary } from '../auth/session';
import { allergens, diets } from './profile';

export function FoodProfile({ profile }: { profile: ProfileSummary }) {
  const diet = diets.find((option) => option.value === profile.diet);
  const exclusions = profile.allergens.map((key) => allergens[key]).join(', ');

  return (
    <section
      aria-label="Food profile"
      className="rounded-3xl border border-sand bg-[#fbf0df] px-5 pt-3 pb-5 sm:px-6"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-display text-xl font-bold tracking-tight">
          Food profile
        </h2>
        <Link
          to="/preferences"
          aria-label="Edit preferences"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-terracotta hover:underline"
        >
          <Pencil size={15} aria-hidden /> Edit
        </Link>
      </div>
      <ul className="space-y-3 text-sm font-medium [&_svg]:shrink-0 [&_svg]:text-leaf">
        {diet && (
          <li className="flex items-center gap-3">
            <diet.icon size={18} aria-hidden /> {diet.label}
          </li>
        )}
        <li className="flex items-center gap-3">
          <Wallet size={18} aria-hidden /> ₹
          {profile.budget.toLocaleString('en-IN')} per order
        </li>
        <li className="flex items-start gap-3">
          <ShieldCheck size={18} aria-hidden />
          {exclusions ? `Avoiding ${exclusions}` : 'No allergens selected'}
        </li>
      </ul>
    </section>
  );
}
