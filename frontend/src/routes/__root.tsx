import {
  createRootRoute,
  Link,
  Navigate,
  Outlet,
  useMatches,
} from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import cloche from '../assets/cloche.svg';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { Button } from '../components/ui/Button';
import { Account } from '../features/auth/Account';
import { sessionQuery } from '../features/auth/session';
import { RequestError } from '../lib/request';

export const Route = createRootRoute({
  component: Layout,
  errorComponent: () => (
    <main className="mx-auto max-w-md space-y-4 p-6 text-center">
      <h1 className="font-display text-2xl font-bold">
        We couldn’t display this page.
      </h1>
      <p role="alert">
        Reload to see the latest details. If you were checking out, check Recent
        orders or your group status before trying again.
      </p>
      <Button onClick={() => location.reload()}>Reload page</Button>
    </main>
  ),
  notFoundComponent: () => (
    <div className="m-auto p-8 text-center">
      <h1 className="mb-4 font-display text-3xl font-bold">Page not found</h1>
      <Link to="/" className="text-terracotta underline">
        Back to Twiggy Genie
      </Link>
    </div>
  ),
});

function Layout() {
  const session = useQuery(sessionQuery);
  const routeId = useMatches({
    select: (matches) => matches.at(-1)?.routeId ?? '',
  });
  const account = session.isSuccess ? session.data : null;

  function page() {
    if (session.isPending)
      return (
        <p role="status" className="m-auto">
          Checking your session…
        </p>
      );
    if (session.isError)
      return (
        <div className="m-auto space-y-4 text-center">
          <p role="alert">
            {session.error instanceof RequestError
              ? session.error.message
              : 'We couldn’t check your session.'}
          </p>
          <Button
            disabled={session.isFetching}
            onClick={() => void session.refetch()}
          >
            Try again
          </Button>
        </div>
      );
    if (!account && ['/', '/onboarding', '/preferences'].includes(routeId))
      return <Navigate to="/login" replace />;
    if (account && routeId === '/preferences' && !account.profile)
      return <Navigate to="/onboarding" replace />;
    if (
      account &&
      ['/login', '/signup', '/', '/onboarding'].includes(routeId)
    ) {
      const destination = account.profile ? '/' : '/onboarding';
      if (routeId !== destination) return <Navigate to={destination} replace />;
    }
    return <Outlet key={account?.userId} />;
  }

  return (
    <div className="flex min-h-dvh flex-col px-[5%]">
      <header className="relative flex h-18 items-center justify-between border-b border-sand sm:h-21">
        <Link
          to="/"
          className="flex items-center gap-2 font-display text-[clamp(1.2rem,3vw,2rem)] font-black tracking-tight text-terracotta"
        >
          <img src={cloche} alt="" className="w-8 sm:w-11" /> Twiggy Genie
        </Link>
        <div className="flex items-center gap-6">
          <div className={account ? 'hidden lg:block' : ''}>
            <ConnectionStatus />
          </div>
          {account && <Account session={account} />}
        </div>
      </header>
      {account && (
        <p className="truncate py-3 text-center text-sm text-coffee/80 sm:hidden">
          {account.name}
          {account.profile && ` · ${account.profile.city}`}
        </p>
      )}
      {page()}
    </div>
  );
}
