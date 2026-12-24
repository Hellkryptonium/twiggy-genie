import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { chromium } from 'playwright-core';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/configure-app.js';
import { Database } from '../dist/database/database.service.js';
import { serveFrontend } from '../dist/serve-frontend.js';

if (
  !['localhost', '127.0.0.1'].includes(
    new URL(process.env.DATABASE_URL).hostname,
  )
)
  throw new Error('Account verification requires local PostgreSQL');

const origin = 'http://127.0.0.1:3106';
process.env.BETTER_AUTH_URL = origin;
process.env.BETTER_AUTH_SECRET = randomUUID();
delete process.env.GEMINI_API_KEY;

async function journey(browser, mobile, email) {
  const viewport = mobile
    ? { width: 390, height: 844 }
    : { width: 1366, height: 768 };
  const context = await browser.newContext({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.name));
  const press = (locator) => (mobile ? locator.tap() : locator.click());
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const password = randomUUID();
  const edit = () =>
    press(page.getByRole('link', { name: 'Edit preferences' }));
  const fits = async () => {
    await page.evaluate(() => document.fonts.ready);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      'Horizontal overflow',
    );
  };
  const signOut = async () => {
    await press(button('Sign out'));
    await button('Sign in').waitFor();
    assert.equal(
      (await context.request.get(origin + '/api/profile')).status(),
      401,
    );
    await page.reload();
    await button('Sign in').waitFor();
    assert.equal(await page.getByLabel('Your food request').count(), 0);
  };

  await page.goto(origin + '/Preferences/');
  await button('Sign in').waitFor();
  await press(page.getByRole('link', { name: 'Sign up' }));
  await field('Name').fill('Asha');
  await field('Email address').fill(email);
  await field('Password').fill(password);
  await fits();
  await press(button('Create account'));
  await page.waitForURL(origin + '/onboarding');
  await page.reload();
  await field('City').selectOption('Bengaluru');
  await field('Delivery address').fill('12 Sample Street');
  await press(page.getByText('Vegetarian', { exact: true }));
  await press(field('Peanuts'));
  await press(button('₹500'));
  await fits();
  await press(button('Save and continue'));
  await page.getByText('Avoiding Peanuts').waitFor();
  await edit();
  await field('Delivery address').fill('Discard this edit');
  await press(page.getByRole('link', { name: 'Cancel' }));
  await edit();
  assert.equal(
    await field('Delivery address').inputValue(),
    '12 Sample Street',
  );
  assert(await field('Peanuts').isChecked());
  await field('Default budget per order').fill('350');
  await fits();
  await press(button('Save changes'));
  await page.getByText('₹350 per order').waitFor();
  await page.reload();
  await page.getByText('₹350 per order').waitFor();
  await fits();

  // The layout reads the cart. Use the same web session to add a seeded dish.
  const added = await context.request.post(origin + '/api/cart/items', {
    data: { dish_id: 'D0001' },
  });
  assert.equal(added.status(), 200);
  await field('Your food request').fill('Private draft');
  await press(button('Refresh cart'));
  if (mobile) await press(page.getByRole('button', { name: /Your cart · 1/ }));
  await page.getByText(/Mysore Masala Dosa/).waitFor();
  assert.equal(await field('Your food request').inputValue(), 'Private draft');
  await fits();
  await signOut();
  if (!mobile) {
    await press(page.getByRole('link', { name: 'Sign up' }));
    await field('Name').fill('Asha');
    await field('Email address').fill(email);
    await field('Password').fill(password);
    await press(button('Create account'));
    await page.getByText(/already registered/).waitFor();
    await press(page.getByRole('link', { name: 'Sign in' }));
  }
  await field('Email address').fill(email);
  if (mobile) {
    await field('Password').fill(randomUUID());
    await press(button('Sign in'));
    await page.getByText(/Check your email and password/).waitFor();
  }
  await field('Password').fill(password);
  await press(button('Sign in'));
  await page.getByText('₹350 per order').waitFor();
  assert.equal(await field('Your food request').inputValue(), '');
  if (mobile) await press(page.getByRole('button', { name: /Your cart · 1/ }));
  await page.getByText(/Mysore Masala Dosa/).waitFor();
  await press(button('Remove Mysore Masala Dosa'));
  await page.getByText('Your cart is empty', { exact: true }).waitFor();
  if (mobile)
    await press(page.getByRole('button', { name: 'Your cart', exact: true }));
  await field('Your food request').fill('Find a dosa');
  await press(button('Send'));
  const chat = page.getByRole('log', { name: 'Conversation' });
  await chat.getByTitle('search_restaurants').waitFor();
  const cards = chat.getByRole('list', { name: 'Dish suggestions' });
  await cards.waitFor();
  assert.equal(await chat.getByText(/model calls?/).count(), 0);
  await fits();
  await page.reload();
  await chat.getByText('Find a dosa').waitFor();
  await chat.getByTitle('search_restaurants').waitFor({ state: 'attached' });
  await press(cards.getByRole('button', { name: /^Add / }).first());
  const approve = page.getByRole('button', { name: /^Place order ·/ });
  await approve.waitFor();
  await fits();
  await press(button('Decline'));
  await chat.getByText(/No order placed/).waitFor();
  if (mobile) await press(page.getByRole('button', { name: /Your cart · 1/ }));
  await press(button('Review order'));
  await approve.waitFor();
  await page.reload();
  await chat.getByText(/Past preview/).waitFor();
  assert.equal(await approve.count(), 0);
  await fits();
  if (mobile) await press(page.getByRole('button', { name: /Your cart · 1/ }));
  await press(button('Review order'));
  await press(approve);
  await chat.getByText('Live', { exact: true }).waitFor();
  await fits();
  await page.reload();
  await chat.getByText('Live', { exact: true }).waitFor();
  const history = await context.request.get(origin + '/api/genie/history');
  const { turns } = await history.json();
  const placed = turns.filter((turn) => turn.status === 'PLACED');
  assert.equal(placed.length, 1);
  const cancelled = await context.request.post(
    origin + '/api/orders/' + placed[0].order_id + '/cancel',
  );
  assert.equal(cancelled.status(), 200);
  await chat.getByText('Order cancelled', { exact: true }).waitFor();
  assert.equal(await chat.getByText('Live', { exact: true }).count(), 0);
  await fits();
  await signOut();
  await context.close();
  assert.deepEqual(errors, []);
  console.log(
    mobile ? 'Mobile Chrome emulation passed' : 'Desktop Chrome passed',
  );
}

const app = await NestFactory.create(AppModule, {
  logger: false,
  abortOnError: false,
});
let browser;
try {
  configureApp(app);
  serveFrontend(app);
  await app.listen(3106, '127.0.0.1');
  browser = await chromium.launch({ channel: 'chrome' });
  for (const mobile of [false, true]) {
    const email = randomUUID() + '@example.com';
    try {
      await journey(browser, mobile, email);
    } finally {
      await app.get(Database).db.delete(user).where(eq(user.email, email));
    }
  }
} finally {
  await browser?.close();
  await app.close();
}
