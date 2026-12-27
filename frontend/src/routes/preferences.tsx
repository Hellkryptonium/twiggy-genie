import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Button } from '../components/ui/Button';
import { sessionQuery } from '../features/auth/session';
import { preferencesQuery } from '../features/profile/profile';
import { ProfilePage } from '../features/profile/ProfilePage';
import { RequestError } from '../lib/request';

export const Route = createFileRoute('/preferences')({
  component: Preferences,
});

function Preferences() {
  const session = useQuery({ ...sessionQuery, refetchOnMount: false });
  const profile = useQuery(preferencesQuery(session.data?.profile?.id ?? null));
  if (profile.isPending)
    return (
      <p role="status" className="m-auto">
        Loading preferences…
      </p>
    );
  if (profile.isError)
    return (
      <main className="m-auto space-y-4 text-center">
        <p role="alert">
          {profile.error instanceof RequestError
            ? profile.error.message
            : 'We couldn’t load your preferences.'}
        </p>
        <Link to="/" className="mr-4 text-terracotta underline">
          Cancel
        </Link>
        <Button
          disabled={profile.isFetching}
          onClick={() => void profile.refetch()}
        >
          Try again
        </Button>
      </main>
    );
  return <ProfilePage saved={profile.data} />;
}
