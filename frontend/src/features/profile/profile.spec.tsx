import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyCart, openPage, savedProfile, shopper } from '../../test-page';
import { sessionQuery } from '../auth/session';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function payload(request: RequestInit) {
  if (typeof request.body !== 'string') throw new Error('Expected JSON text');
  return JSON.parse(request.body);
}

function setup(savedCity?: string) {
  const state = { city: savedCity, status: 200, shopper };
  const save = vi.fn((options: RequestInit) => {
    if (state.status === 200) state.city = payload(options).city;
    return Response.json({}, { status: state.status });
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, options: RequestInit) => {
      if (path === '/api/health') return Response.json({ status: 'ok' });
      if (path === '/api/cart') return Response.json(emptyCart);
      if (path === '/api/genie/history') return Response.json({ turns: [] });
      if (path === '/api/auth/get-session') return Response.json(state.shopper);
      if (options.method === 'PUT' && path === '/api/profile')
        return save(options);
      if (path === '/api/profile')
        return Response.json(
          { ...savedProfile, city: state.city },
          { status: state.city ? 200 : 404 },
        );
      throw new Error('Unexpected request');
    }),
  );
  const client = openPage('/onboarding');
  return { state, save, client, user: userEvent.setup() };
}

const submit = () => screen.getByRole('button', { name: 'Save and continue' });

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(await screen.findByLabelText('City'), 'Chennai');
  await user.type(screen.getByLabelText('Delivery address'), '  Flat 4  ');
  await user.click(screen.getByLabelText('Jain'));
  await user.click(screen.getByRole('button', { name: '₹500' }));
}

it('saves the chosen restrictions and uses the refreshed session for the welcome screen', async () => {
  const { user, save, client } = setup();
  await fill(user);
  expect(screen.getAllByRole('option')).toHaveLength(7);
  expect(screen.getAllByRole('radio')).toHaveLength(4);
  expect(screen.getAllByRole('checkbox')).toHaveLength(7);
  await user.click(screen.getByLabelText('Tree nuts'));
  await user.click(screen.getByLabelText('Dairy'));
  const price = screen.getByRole('spinbutton');
  await user.clear(price);
  await user.type(price, '450');
  await user.click(submit());
  await screen.findByRole('button', { name: 'Copy draft' });
  expect(save).toHaveBeenCalledTimes(1);
  const [request] = save.mock.calls[0];
  expect(request.headers).toMatchObject({
    'If-None-Match': '*',
    'X-User-Id': shopper.user.id,
  });
  expect(payload(request)).toEqual({
    city: 'Chennai',
    address: 'Flat 4',
    diet: 'jain',
    budget: 450,
    allergens: ['dairy', 'tree_nut'],
  });
  expect(client.getQueryData(sessionQuery.queryKey)?.profile?.city).toBe(
    'Chennai',
  );
});

it('requires the delivery details, diet and a positive whole-rupee budget', async () => {
  const { user, save } = setup();
  await screen.findByLabelText('City');
  await user.click(submit());
  await fill(user);
  const price = screen.getByRole('spinbutton');
  for (const value of ['0', '3.5', '-5', '2147483648']) {
    await user.clear(price);
    await user.type(price, value);
    await user.click(submit());
  }
  await user.click(screen.getByRole('button', { name: '₹300' }));
  const address = screen.getByLabelText('Delivery address');
  await user.clear(address);
  await user.type(address, '   ');
  await user.click(submit());
  await screen.findByText('Enter your delivery address.');
  expect(save).not.toHaveBeenCalled();
});

it('retains the fields on a failed save and accepts no exclusions on retry', async () => {
  const { user, save, state } = setup();
  await fill(user);
  state.status = 503;
  await user.click(submit());
  await screen.findByText(/Couldn’t save/);
  expect(save).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Jain')).toHaveProperty('checked', true);
  state.status = 200;
  await user.click(submit());
  await screen.findByText('Chennai');
  expect(payload(save.mock.calls[1][0])).toMatchObject({
    allergens: [],
    budget: 500,
    address: 'Flat 4',
  });
});

it('handles a stale setup and returns to login if the session expires', async () => {
  const { user, state } = setup();
  await fill(user);
  state.status = 412;
  await user.click(submit());
  await screen.findByText(/already exists/);
  state.status = 401;
  await user.click(submit());
  await screen.findByRole('button', { name: 'Sign in' });
  expect(screen.queryByLabelText('Delivery address')).toBeNull();
});

it('skips setup for an existing profile even on a direct link', async () => {
  const { save } = setup('Mumbai');
  await screen.findByRole('button', { name: 'Copy draft' });
  expect(screen.queryByLabelText('Delivery address')).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it('drops the unfinished form when another tab switched accounts before setup', async () => {
  const { user, state, save } = setup();
  await fill(user);
  state.shopper = { ...shopper, user: { id: 'two', name: 'Ravi' } };
  state.status = 409;
  await user.click(submit());
  expect(save.mock.calls[0][0].headers).toMatchObject({ 'X-User-Id': 'one' });
  await screen.findAllByText('Ravi');
  expect(screen.getByLabelText('Delivery address')).toHaveProperty('value', '');
  expect(screen.getByLabelText('Jain')).toHaveProperty('checked', false);
  expect(save).toHaveBeenCalledTimes(1);
});
