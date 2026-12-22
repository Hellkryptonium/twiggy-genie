import { expect, it } from 'vitest';
import { stagingTarget } from './staging.ts';

const host = 'ep-test-staging.ap-southeast-1.aws.neon.tech';
const url = `postgresql://owner:dummy@${host}/neondb?sslmode=require&channel_binding=require`;
const config = (target: string, expected = host) =>
  `STAGING_HOST=${expected}\nSTAGING_DATABASE_URL="${target}"`;

it('accepts the pinned direct Neon connection with TLS', () => {
  expect(stagingTarget(config(url))).toEqual({ host, value: url });
});

it.each([
  '',
  `DATABASE_URL=${url}`,
  config(url, 'ep-other.ap-southeast-1.aws.neon.tech'),
  config(url.replace(host, 'localhost'), 'localhost'),
  config(
    url.replace('staging.', 'staging-pooler.'),
    host.replace('staging.', 'staging-pooler.'),
  ),
  config(url.replace('require', 'disable')),
  config(url + '&sslmode=disable'),
  config(url + '&host=localhost'),
  config('malformed'),
])(
  'rejects unsafe or missing staging settings before connecting (case %#)',
  (input) => {
    expect(() => stagingTarget(input)).toThrow('Set STAGING_HOST');
  },
);
