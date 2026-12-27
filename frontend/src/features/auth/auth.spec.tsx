import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyCart, openPage, savedProfile, shopper } from '../../test-page';
import { sessionQuery } from './session';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockAccount(signedIn = false) {
  const state = { signedIn, profile: 200, post: 200, shopper };
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === '/api/health') return Response.json({ status: 'ok' });
    if (path === '/api/cart') return Response.json(emptyCart);
    if (path === '/api/genie/history') return Response.json({ turns: [] });
    if (path === '/api/auth/get-session')
      return Response.json(state.signedIn ? state.shopper : null);
    if (path === '/api/profile')
      return Response.json(
        { ...savedProfile, id: state.shopper.user.id, city: 'Pune' },
        {
          status: state.profile,
          headers: { 'X-Request-Id': 'profile-reference' },
        },
      );
    if (options.method === 'POST' && state.post === 200)
      state.signedIn = path !== '/api/auth/sign-out';
    return Response.json({}, { status: state.post });
  });
  vi.stubGlobal('fetch', fetch);
  return { state, fetch };
}

const button = (name: string) => screen.findByRole('button', { name });

it('starts a demo without submitting the sign-in fields or asking for a profile', async () => {
  const { fetch } = mockAccount();
  openPage();
  const user = userEvent.setup();
  await credentials(user);
  await user.click(await button('Try demo'));
  await screen.findByLabelText('Your food request');
  expect(
    fetch.mock.calls.filter(([, options]) => options.method === 'POST'),
  ).toEqual([['/api/auth/demo', expect.objectContaining({ body: '{}' })]]);
  expect(screen.queryByLabelText('Delivery address')).toBeNull();
});

it('leaves sign-in available while a demo start is rate limited', async () => {
  const { state } = mockAccount();
  state.post = 429;
  openPage();
  const user = userEvent.setup();
  await user.click(await button('Try demo'));
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /Too many attempts/,
  );
  state.post = 200;
  await credentials(user);
  await user.click(await button('Sign in'));
  await button('Sign out');
});

it.each(['/ONBOARDING', '/Preferences/'])(
  'guards a mixed-case link to %s',
  async (path) => {
    mockAccount();
    openPage(path);
    await button('Sign in');
    expect(screen.queryByLabelText('Delivery address')).toBeNull();
  },
);

it('discards the old draft when a session refresh finds another account', async () => {
  const { state } = mockAccount(true);
  const client = openPage();
  await userEvent
    .setup()
    .type(await screen.findByRole('textbox'), 'Private meal');
  state.shopper = { ...shopper, user: { id: 'two', name: 'Ravi' } };
  await act(async () => {
    await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
  });
  await screen.findByText('Ravi');
  expect(screen.getByRole('textbox')).toHaveProperty('value', '');
});

async function credentials(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    await screen.findByLabelText('Email address'),
    'test@example.com',
  );
  await user.type(screen.getByLabelText('Password'), 'test-password');
}

it('redirects visitors, signs up, and keeps a profile-less shopper signed in', async () => {
  const { fetch, state } = mockAccount();
  state.profile = 404;
  const user = userEvent.setup();
  const client = openPage();
  await user.click(await screen.findByRole('link', { name: 'Sign up' }));
  await user.type(await screen.findByLabelText('Name'), ' Asha ');
  await credentials(user);
  await user.click(await button('Show password'));
  expect(screen.getByLabelText('Password').getAttribute('type')).toBe('text');
  await user.click(await button('Hide password'));
  await user.click(await button('Create account'));
  await screen.findByRole('heading', { name: 'Your food profile' });
  expect(screen.queryByLabelText('Your food request')).toBeNull();
  expect(fetch).toHaveBeenCalledWith(
    '/api/auth/sign-up/email',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        name: 'Asha',
        email: 'test@example.com',
        password: 'test-password',
      }),
    }),
  );
  expect(client.getQueryData(sessionQuery.queryKey)).toEqual({
    userId: 'one',
    name: 'Asha',
    expiresAt: Date.parse(shopper.session.expiresAt),
    profile: null,
  });
});

it('restores the account, signs out, and clears the draft before another login', async () => {
  const { fetch } = mockAccount(true);
  const user = userEvent.setup();
  const client = openPage('/login');
  await screen.findByText('Pune');
  await user.type(screen.getByRole('textbox'), 'Private meal');
  await user.click(await button('Sign out'));
  await button('Sign in');
  expect(client.getQueryData(sessionQuery.queryKey)).toBeNull();
  expect(screen.queryByDisplayValue('Private meal')).toBeNull();
  await credentials(user);
  await user.click(await button('Sign in'));
  await screen.findByText('Pune');
  expect(fetch).toHaveBeenCalledWith(
    '/api/auth/sign-in/email',
    expect.objectContaining({ method: 'POST' }),
  );
  expect(screen.getByRole('textbox')).toHaveProperty('value', '');
});

it.each([
  ['login', 401, /Check your email and password/],
  ['signup', 422, /already registered/],
  ['login', 429, /Too many attempts/],
] as const)(
  'shows %s failure %i without retrying the submission',
  async (mode, status, message) => {
    const { state, fetch } = mockAccount();
    state.post = status;
    const user = userEvent.setup();
    openPage('/' + mode);
    if (mode === 'signup')
      await user.type(await screen.findByLabelText('Name'), 'Asha');
    await credentials(user);
    await user.click(
      await button(mode === 'signup' ? 'Create account' : 'Sign in'),
    );
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    expect(
      fetch.mock.calls.filter(([, options]) => options.method === 'POST'),
    ).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  },
);

it('lets a shopper retry a failed profile read, then removes the signed-in view on expiry', async () => {
  const { state } = mockAccount(true);
  state.profile = 503;
  const client = openPage();
  await screen.findByText(
    'We couldn’t check your profile. Reference profile-reference',
  );
  state.profile = 200;
  await userEvent.setup().click(await button('Try again'));
  await screen.findByText('Pune');
  state.profile = 401;
  await act(async () => {
    await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
  });
  await button('Sign in');
  expect(screen.queryByText('Pune')).toBeNull();
});

it('keeps a failed sign-out visible and allows a second attempt', async () => {
  const { state } = mockAccount(true);
  state.post = 500;
  const user = userEvent.setup();
  openPage();
  await user.click(await button('Sign out'));
  await screen.findByText(/Sign-out failed/);
  state.post = 200;
  await user.click(await button('Sign out'));
  await button('Sign in');
});
