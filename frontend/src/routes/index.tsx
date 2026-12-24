import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { ShieldCheck } from 'lucide-react';
import tiffin from '../assets/tiffin.webp';
import { sessionQuery } from '../features/auth/session';
import { CartPanel } from '../features/cart/CartPanel';
import { FoodProfile } from '../features/profile/FoodProfile';
import { RequestDraft } from '../features/welcome/RequestDraft';

export const Route = createFileRoute('/')({ component: Welcome });

function Welcome() {
  const { data } = useQuery({ ...sessionQuery, refetchOnMount: false });
  if (!data?.profile) return null;
  return (
    <main className="mx-auto flex w-full max-w-[86rem] grow flex-col gap-6 pb-6 sm:py-6 lg:flex-row lg:items-center lg:gap-[5%]">
      <section
        aria-label="Chat with Genie"
        className="mx-auto flex w-full max-w-2xl min-w-0 flex-1 flex-col items-center justify-center text-center"
      >
        <img
          src={tiffin}
          width="1536"
          height="1024"
          alt=""
          fetchPriority="high"
          className="mb-2 w-[clamp(10rem,26svh,17rem)] max-w-[76vw] sm:w-[clamp(12rem,34svh,23rem)]"
        />
        <h1 className="font-display text-[clamp(2.25rem,10.5vw,3rem)] leading-[1.05] font-extrabold tracking-[-0.04em] sm:text-[clamp(2.75rem,4.5vw,3.8rem)]">
          What are you <em className="text-terracotta">craving?</em>
        </h1>
        <p className="mt-3 mb-5 text-balance text-base text-coffee/80 sm:mt-4 sm:mb-7 sm:text-lg">
          Start with a dish, a budget, or a little of both.
        </p>
        <RequestDraft />
        <p className="mt-6 flex items-center justify-center gap-2 text-sm text-coffee/75 sm:mt-9">
          <ShieldCheck size={18} aria-hidden className="shrink-0" />
          Draft only. Nothing is sent or ordered.
        </p>
      </section>
      <aside
        aria-label="Order details"
        className="contents lg:flex lg:w-[clamp(20rem,27vw,24rem)] lg:shrink-0 lg:flex-col lg:gap-5"
      >
        <CartPanel profileId={data.profile.id} />
        <FoodProfile profile={data.profile} />
      </aside>
    </main>
  );
}
