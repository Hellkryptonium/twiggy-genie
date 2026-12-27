import { queryOptions } from '@tanstack/react-query';
import { RequestError } from '../../lib/request';
import type { SavedProfile } from '../profile/profile';

export type ProfileSummary = Pick<
  SavedProfile,
  'id' | 'city' | 'diet' | 'allergens' | 'budget'
>;

export type Session = {
  userId: string;
  name: string;
  expiresAt: number;
  profile: ProfileSummary | null;
};

// Better Auth owns the cookie. Only keep the fields the page needs.
async function readSession(signal: AbortSignal): Promise<Session | null> {
  const options = {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  };
  const response = await fetch('/api/auth/get-session', options);
  if (response.status === 401) return null;
  if (!response.ok)
    throw new RequestError('We couldn’t check your session.', response);
  const data = await response.json();
  if (data === null) return null;
  const expiresAt = Date.parse(data.session.expiresAt);
  if (!Number.isFinite(expiresAt)) throw new Error('Invalid session');
  if (expiresAt <= Date.now()) return null;

  const profile = await fetch('/api/profile', {
    ...options,
    headers: { 'X-User-Id': data.user.id },
  });
  if (profile.status === 401) return null;
  if (!profile.ok && profile.status !== 404)
    throw new RequestError('We couldn’t check your profile.', profile);
  let summary = null;
  if (profile.ok) {
    const { id, city, diet, allergens, budget }: ProfileSummary =
      await profile.json();
    summary = { id, city, diet, allergens, budget };
  }
  return {
    userId: data.user.id,
    name: data.user.name,
    expiresAt,
    profile: summary,
  };
}

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: ({ signal }) => readSession(signal),
  retry: false,
  networkMode: 'always',
  // Recheck on expiry even if the shopper leaves this tab open.
  refetchInterval: ({ state }) =>
    state.status === 'success' && state.data
      ? Math.max(1000, Math.min(state.data.expiresAt - Date.now(), 2147483647))
      : false,
});

export async function postAuth(
  action: 'demo' | 'sign-up/email' | 'sign-in/email' | 'sign-out',
  fields: Record<string, string> = {},
) {
  const response = await fetch('/api/auth/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);

  if (response?.ok) return;
  if (!response || response.status >= 500)
    throw new RequestError(
      'Couldn’t reach your account. Please try again.',
      response,
    );
  if (response?.status === 429)
    throw new Error('Too many attempts. Wait a moment and try again.');
  if (action === 'demo' && response?.status === 409)
    throw new Error('Already signed in. Refresh to continue.');
  if (action === 'demo')
    throw new Error('Couldn’t start the demo. Please try again.');
  if (action === 'sign-in/email' && response?.status === 401)
    throw new Error('Check your email and password and try again.');
  if (action === 'sign-up/email' && response?.status === 422)
    throw new Error('This email is already registered. Try signing in.');
  if (response?.status === 400)
    throw new Error('Check your email address and password.');
  throw new Error('Couldn’t reach your account. Please try again.');
}
