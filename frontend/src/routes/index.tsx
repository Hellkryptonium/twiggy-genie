import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { UsersRound } from 'lucide-react';
import { Button } from '../components/ui/Button';
import {
  GroupOrders,
  hasGroup,
  openGroupKey,
} from '../features/group/GroupOrders';
import { pendingInvite } from '../features/group/group';
import { createFileRoute } from '@tanstack/react-router';
import tiffin from '../assets/tiffin.webp';
import { sessionQuery, type ProfileSummary } from '../features/auth/session';
import { CartPanel } from '../features/cart/CartPanel';
import { FoodProfile } from '../features/profile/FoodProfile';
import { ChatPanel } from '../features/chat/ChatPanel';
import { RecentOrders } from '../features/chat/RecentOrders';
import { useChat } from '../features/chat/useChat';

export const Route = createFileRoute('/')({ component: Welcome });

function Welcome() {
  const { data } = useQuery({ ...sessionQuery, refetchOnMount: false });
  if (!data?.profile) return null;
  return <Workspace key={data.profile.id} profile={data.profile} />;
}

function Workspace({ profile }: { profile: ProfileSummary }) {
  const key = openGroupKey(profile);
  const [open, setOpen] = useState(
    () =>
      !!sessionStorage.getItem(pendingInvite) ||
      sessionStorage.getItem(key) === '1',
  );
  const toggle = (value: boolean) => {
    if (value) sessionStorage.setItem(key, '1');
    else sessionStorage.removeItem(key);
    setOpen(value);
  };
  if (open)
    return <GroupOrders profile={profile} onClose={() => toggle(false)} />;
  return <Home profile={profile} start={() => toggle(true)} />;
}

function Home({
  profile,
  start,
}: {
  profile: ProfileSummary;
  start: () => void;
}) {
  const chat = useChat(profile.id);
  return (
    <main className="mx-auto flex w-full max-w-[86rem] grow flex-col gap-4 pb-6 sm:gap-6 sm:py-6 lg:flex-row lg:items-center lg:gap-[5%]">
      <section
        aria-label="Chat with Genie"
        className="mx-auto flex w-full max-w-2xl min-w-0 flex-1 flex-col items-center justify-center text-center"
      >
        <ChatPanel chat={chat}>
          <img
            src={tiffin}
            width="1536"
            height="1024"
            alt=""
            fetchPriority="high"
            className="mb-2 w-[clamp(8rem,20svh,12rem)] sm:w-[clamp(12rem,34svh,23rem)]"
          />
          <h1 className="font-display text-[clamp(1.625rem,8vw,3rem)] leading-[1.05] font-extrabold tracking-[-0.04em] sm:text-[clamp(2.75rem,4.5vw,3.8rem)]">
            What are you <em className="text-terracotta">craving?</em>
          </h1>
          <p className="mt-2 mb-4 text-balance text-base text-coffee/80 sm:mt-4 sm:mb-7 sm:text-lg">
            Type a request or pick a suggestion.
          </p>
        </ChatPanel>
      </section>
      <aside
        aria-label="Order details"
        className="contents lg:flex lg:w-[clamp(20rem,27vw,24rem)] lg:shrink-0 lg:flex-col lg:gap-5"
      >
        <CartPanel
          query={chat.cart}
          chatMax={chat.turns.at(-1)?.limits?.max}
          historyReady={chat.history.isSuccess}
          approval={chat.active}
          disabled={chat.disabled}
          onSend={chat.submit}
        />
        <Button variant="outline" disabled={chat.busy} onClick={start}>
          <UsersRound size={18} />
          {hasGroup(profile) ? 'Open group order' : 'Start group order'}
        </Button>
        <RecentOrders profileId={profile.id} />
        <FoodProfile profile={profile} />
      </aside>
    </main>
  );
}
