import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { postAuth, sessionQuery, type Session } from './session';

export function Account({ session }: { session: Session }) {
  const client = useQueryClient();
  const logout = useMutation({
    mutationFn: () => postAuth('sign-out'),
    networkMode: 'always',
    onSuccess: async () => {
      await client.cancelQueries();
      client.setQueryData(sessionQuery.queryKey, null);
      client.removeQueries({ type: 'inactive' });
    },
  });

  return (
    <div className="flex items-center gap-3 sm:gap-5">
      <div className="hidden text-right sm:block">
        <p className="max-w-56 truncate font-semibold">{session.name}</p>
        {session.profile && (
          <p className="text-sm text-coffee/75">{session.profile.city}</p>
        )}
      </div>
      <Button
        variant="outline"
        disabled={logout.isPending}
        onClick={() => logout.mutate()}
      >
        <LogOut size={16} aria-hidden />
        {logout.isPending ? 'Signing out…' : 'Sign out'}
      </Button>
      {logout.isError && (
        <p
          role="alert"
          className="absolute top-full right-0 mt-1 rounded-lg bg-porcelain p-2 text-sm text-terracotta"
        >
          Sign-out failed. Please try again.
        </p>
      )}
    </div>
  );
}
