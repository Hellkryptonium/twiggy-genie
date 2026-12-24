import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyCart, openPage, shopper } from '../../test-page';
import { sessionQuery } from '../auth/session';

function payload(request: RequestInit) {
  if (typeof request.body !== 'string') throw new Error('Expected JSON');
  return JSON.parse(request.body);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const state = {
    shopper,
    profile: {
      id: 'first',
      address: 'Flat 4',
      city: 'Chennai',
      diet: 'jain',
      budget: 450,
      allergens: ['tree_nut'],
      lat: 13,
      lng: 80,
    },
    read: 200,
    write: 200,
  };
  const save = vi.fn((request: RequestInit) => {
    if (state.write === 200) Object.assign(state.profile, payload(request));
    return Response.json({}, { status: state.write });
  });
  vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
    if (url === '/api/health') return Response.json({ status: 'ok' });
    if (url === '/api/cart') return Response.json(emptyCart);
    if (url === '/api/genie/history') return Response.json({ turns: [] });
    if (url === '/api/auth/get-session') return Response.json(state.shopper);
    if (url !== '/api/profile') throw new Error('Unexpected request');
    if (request.method === 'PUT') return save(request);
    return Response.json(state.profile, {
      status: state.read,
      headers: { ETag: '"original"' },
    });
  });
  const client = openPage();
  const user = userEvent.setup();
  const edit = async () =>
    user.click(await screen.findByRole('link', { name: 'Edit preferences' }));
  return { state, save, client, user, edit };
}

const submit = () => screen.getByRole('button', { name: 'Save changes' });

it('prefills all five fields, saves edits and drops the old address on exit', async () => {
  const { user, edit, save, client } = setup();
  await edit();
  const city = await screen.findByLabelText('City');
  expect(city).toHaveProperty('value', 'Chennai');
  expect(screen.getByLabelText('Jain')).toHaveProperty('checked', true);
  expect(screen.getByLabelText('Tree nuts')).toHaveProperty('checked', true);
  expect(screen.getByRole('spinbutton')).toHaveProperty('value', '450');
  const address = screen.getByDisplayValue('Flat 4');
  await user.selectOptions(city, 'Pune');
  await user.clear(address);
  await user.type(address, 'New street');
  await user.click(screen.getByLabelText('Vegetarian'));
  await user.click(screen.getByLabelText('Tree nuts'));
  await user.click(screen.getByRole('button', { name: '₹500' }));
  await user.click(submit());
  await screen.findByRole('button', { name: 'Copy draft' });
  expect(client.getQueryData(sessionQuery.queryKey)?.profile?.city).toBe(
    'Pune',
  );
  await screen.findByText('Vegetarian');
  expect(screen.getByText('No allergens selected')).toBeTruthy();
  await waitFor(() =>
    expect(client.getQueryData(['preferences', 'first'])).toBeUndefined(),
  );
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].headers).toEqual({
    'Content-Type': 'application/json',
    'X-User-Id': shopper.user.id,
    'If-Match': '"original"',
  });
  expect(payload(save.mock.calls[0][0])).toEqual({
    city: 'Pune',
    address: 'New street',
    diet: 'veg',
    allergens: [],
    budget: 500,
  });
  await edit();
  await screen.findByDisplayValue('New street');
});

it('retries a failed read and cancels without sending a write', async () => {
  const { user, edit, state, save } = setup();
  await screen.findByText('Chennai');
  state.read = 503;
  await edit();
  await screen.findByText(/couldn’t load your preferences/);
  state.read = 200;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await user.clear(await screen.findByDisplayValue('Flat 4'));
  await user.click(screen.getByRole('link', { name: 'Cancel' }));
  await edit();
  await screen.findByDisplayValue('Flat 4');
  expect(save).not.toHaveBeenCalled();
});

it('keeps coordinates on a diet edit and handles a stale or expired session', async () => {
  const { user, edit, state, save } = setup();
  await edit();
  await user.click(await screen.findByLabelText('Vegetarian'));
  state.write = 412;
  await user.click(submit());
  await screen.findByText(/Refresh before editing/);
  expect(payload(save.mock.calls[0][0])).toMatchObject({ lat: 13, lng: 80 });
  expect(screen.getByLabelText('Vegetarian')).toHaveProperty('checked', true);
  state.write = 401;
  await user.click(submit());
  await screen.findByRole('button', { name: 'Sign in' });
  expect(screen.queryByDisplayValue('Flat 4')).toBeNull();
});

it('discards unsaved changes when a session refresh finds another shopper', async () => {
  const { user, edit, state, client, save } = setup();
  await edit();
  await user.type(await screen.findByDisplayValue('Flat 4'), ' private');
  state.shopper = { ...shopper, user: { id: 'two', name: 'Ravi' } };
  state.profile = {
    ...state.profile,
    id: 'second',
    address: 'Flat 8',
    allergens: [],
  };
  await act(async () => {
    await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
  });
  await screen.findByDisplayValue('Flat 8');
  expect(screen.queryByDisplayValue(/private/)).toBeNull();
  expect(screen.getByLabelText('Tree nuts')).toHaveProperty('checked', false);
  expect(save).not.toHaveBeenCalled();
});
