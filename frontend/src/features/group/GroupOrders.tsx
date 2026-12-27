import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, UsersRound } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import type { ProfileSummary } from '../auth/session';
import { GroupCart } from './GroupCart';
import {
  groupRequest,
  pendingInvite,
  useGroupApi,
  type GroupLink,
} from './group';

type Props = { profile: ProfileSummary; onClose: () => void };
const keyFor = (profile: ProfileSummary) => 'twiggy-group-' + profile.id;
export const openGroupKey = (profile: Pick<ProfileSummary, 'id'>) =>
  'twiggy-open-group-' + profile.id;

export function hasGroup(profile: ProfileSummary) {
  return !!sessionStorage.getItem(keyFor(profile));
}

export function GroupOrders({ profile, onClose }: Props) {
  const key = keyFor(profile);
  const [invite, setInvite] = useState(() =>
    sessionStorage.getItem(pendingInvite),
  );
  const [group, setGroup] = useState<GroupLink | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null');
    } catch {
      sessionStorage.removeItem(key);
      return null;
    }
  });
  const request = useGroupApi(profile.id);
  const restaurants = useQuery({
    queryKey: ['group-restaurants', profile.id],
    queryFn: ({ signal }) =>
      request<{ restaurants: { id: string; name: string; cuisine: string }[] }>(
        'restaurants?limit=20',
        undefined,
        signal,
      ),
    enabled: !invite && !group,
    gcTime: 0,
    ...groupRequest,
    refetchOnReconnect: true,
  });
  const enter = useMutation({
    mutationFn: (body: object) =>
      request<GroupLink>(invite ? 'shared-orders/join' : 'shared-orders', body),
    ...groupRequest,
    onSuccess: (result) => {
      sessionStorage.setItem(key, JSON.stringify(result));
      sessionStorage.setItem(openGroupKey(profile), '1');
      sessionStorage.removeItem(pendingInvite);
      setInvite(null);
      setGroup(result);
    },
  });
  function close() {
    sessionStorage.removeItem(pendingInvite);
    onClose();
  }
  return (
    <main className="mx-auto w-full max-w-5xl py-5 sm:py-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <button
          disabled={enter.isPending}
          className="flex min-h-11 items-center gap-2 font-semibold text-terracotta"
          onClick={close}
        >
          <ArrowLeft size={18} />
          Back to Genie
        </button>
        {group && !invite && (
          <Button
            variant="outline"
            onClick={() => {
              enter.reset();
              setGroup(null);
            }}
          >
            New group order
          </Button>
        )}
      </div>
      {group && !invite ? (
        <GroupCart key={group.id} group={group} profile={profile} />
      ) : (
        <section className="mx-auto max-w-md space-y-5 rounded-3xl border border-sand bg-porcelain p-6 shadow-sm">
          <UsersRound className="text-terracotta" size={30} />
          <h1 className="font-display text-3xl font-bold">
            {invite ? 'Join a group order' : 'Start a group order'}
          </h1>
          {invite ? (
            <>
              <p>
                Join with your {profile.city} profile. Friends will see your
                name and dishes. The organiser reviews the total and approves
                delivery to their address.
              </p>
              <Button
                disabled={enter.isPending}
                onClick={() => enter.mutate({ invite })}
              >
                {enter.isPending ? 'Joining…' : 'Join group order'}
              </Button>
            </>
          ) : (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                const values = new FormData(e.currentTarget);
                enter.mutate({
                  restaurant_id: values.get('restaurant'),
                  budget: Number(values.get('budget')),
                });
              }}
            >
              <p>
                Choose one restaurant in {profile.city}. You’ll review the group
                total and approve delivery to your saved address. Your personal
                cart stays separate.
              </p>
              <label className="block font-semibold">
                Restaurant
                <select
                  name="restaurant"
                  className="field font-normal"
                  defaultValue=""
                  required
                >
                  <option value="" disabled>
                    {restaurants.isPending ? 'Loading…' : 'Choose a restaurant'}
                  </option>
                  {restaurants.data?.restaurants.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {r.cuisine}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block font-semibold">
                Group budget (₹)
                <input
                  name="budget"
                  type="number"
                  className="field font-normal"
                  min={1}
                  max={profile.budget}
                  defaultValue={profile.budget}
                  required
                />
              </label>
              {restaurants.isError ? (
                <>
                  <p role="alert">{restaurants.error.message}</p>
                  <Button
                    disabled={restaurants.isFetching}
                    onClick={() => void restaurants.refetch()}
                  >
                    Retry restaurants
                  </Button>
                </>
              ) : restaurants.data && !restaurants.data.restaurants.length ? (
                <p role="status">
                  No eligible restaurants found for your profile.
                </p>
              ) : (
                <Button
                  type="submit"
                  disabled={enter.isPending || !restaurants.isSuccess}
                >
                  {enter.isPending ? 'Creating link…' : 'Create invite link'}
                </Button>
              )}
            </form>
          )}
          {enter.isError && (
            <p role="alert" className="text-terracotta">
              {enter.error.message}
            </p>
          )}
        </section>
      )}
    </main>
  );
}
