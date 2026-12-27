import { queryOptions } from '@tanstack/react-query';
import { Drumstick, Egg, Leaf, Sprout } from 'lucide-react';
import { sessionQuery } from '../auth/session';
import { RequestError } from '../../lib/request';

export const cities = [
  'Bengaluru',
  'Chennai',
  'Delhi',
  'Hyderabad',
  'Mumbai',
  'Pune',
];

export const diets = [
  { value: 'veg', label: 'Vegetarian', icon: Leaf },
  { value: 'jain', label: 'Jain', icon: Sprout },
  { value: 'eggetarian', label: 'Eggetarian', icon: Egg },
  { value: 'nonveg', label: 'Non-veg', icon: Drumstick },
];

export const allergens = {
  dairy: 'Dairy',
  egg: 'Egg',
  gluten: 'Gluten',
  peanut: 'Peanuts',
  shellfish: 'Shellfish',
  soy: 'Soy',
  tree_nut: 'Tree nuts',
};

export type SavedProfile = {
  id: string;
  city: string;
  address: string;
  diet: string;
  allergens: (keyof typeof allergens)[];
  budget: number;
  lat: number | null;
  lng: number | null;
  tag: string;
};

export function preferencesQuery(profileId: string | null) {
  return queryOptions({
    queryKey: ['preferences', profileId],
    enabled: !!profileId,
    // Hold one snapshot while editing. Drop the address when the page closes.
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    queryFn: async ({ signal, client }) => {
      const response = await fetch('/api/profile', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (response.status === 401 || response.status === 404)
        await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      const tag = response.headers.get('ETag');
      if (!response.ok || !tag)
        throw new RequestError('We couldn’t load your preferences.', response);
      const profile: SavedProfile = await response.json();
      if (profile.id !== profileId) {
        await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
        throw new Error('Account changed');
      }
      return { ...profile, tag };
    },
  });
}

export async function saveProfile(
  fields: FormData,
  userId: string | undefined,
  saved?: SavedProfile,
) {
  if (!userId) return 'signed-out';
  const address = fields.get('address');
  if (typeof address !== 'string' || !address.trim())
    throw new Error('Enter your delivery address.');

  const city = fields.get('city');
  const sameAddress =
    saved && saved.city === city && saved.address === address.trim();
  const response = await fetch('/api/profile', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-User-Id': userId,
      ...(saved ? { 'If-Match': saved.tag } : { 'If-None-Match': '*' }),
    },
    body: JSON.stringify({
      city,
      address: address.trim(),
      ...(sameAddress && { lat: saved.lat, lng: saved.lng }),
      diet: fields.get('diet'),
      allergens: fields.getAll('allergens'),
      budget: Number(fields.get('budget')),
    }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);

  if (response?.status === 401) return 'signed-out';
  if (response?.status === 409) return 'account-changed';
  if (response?.status === 412)
    throw new Error(
      saved
        ? 'Your preferences or account changed. Refresh before editing again.'
        : 'A profile already exists. Refresh to load the saved details.',
    );
  if (response?.status === 400)
    throw new Error('Check your delivery details, diet and budget.');
  if (!response?.ok)
    throw new RequestError(
      'Couldn’t save your profile. Please try again.',
      response,
    );
  return 'saved';
}
