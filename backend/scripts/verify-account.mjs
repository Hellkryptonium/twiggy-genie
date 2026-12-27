import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { chromium } from 'playwright-core';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/configure-app.js';
import { Database } from '../dist/database/database.service.js';
import { CartService } from '../dist/modules/ordering/cart.service.js';
import { GeminiService } from '../dist/modules/genie/gemini.js';
import { MealClock } from '../dist/modules/genie/meal-time.js';
import { WeatherService } from '../dist/modules/genie/weather.js';
import { serveFrontend } from '../dist/serve-frontend.js';
import { verifyVoice } from './verify-voice.mjs';
import { verifyGroup } from './verify-group.mjs';
import { verifyDemo } from './verify-demo.mjs';
import { verifyRecovery } from './verify-recovery.mjs';
import { spicyTurn, verifyStarter } from './verify-starter.mjs';

if (
  !['localhost', '127.0.0.1'].includes(
    new URL(process.env.DATABASE_URL).hostname,
  )
)
  throw new Error('Account verification requires local PostgreSQL');

const origin = 'http://127.0.0.1:3106';
process.env.BETTER_AUTH_URL = origin;
process.env.BETTER_AUTH_SECRET = randomUUID();
const starter = process.argv
  .find((arg) => arg.startsWith('--starter='))
  ?.split('=')[1];
const offlineSpicy = starter === 'spicy' && process.argv.includes('--offline');
if (starter !== 'spicy' || offlineSpicy) delete process.env.GEMINI_API_KEY;
else if (!process.env.GEMINI_API_KEY)
  throw new Error(
    'The spicy starter uses live Gemini. Set GEMINI_API_KEY locally.',
  );
const checkWeather = process.argv.includes('--weather');

async function journey(browser, mobile, email, clock) {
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
  if (clock) {
    await field('City').selectOption('Mumbai');
    await field('Delivery address').fill('12 Sample Street');
    await press(page.getByText('Vegetarian', { exact: true }));
    await field('Default budget per order').fill('600');
    await press(button('Save and continue'));
    const chat = page.getByRole('log', { name: 'Conversation' });
    const send = async (time, message) => {
      clock.now = () => new Date('2026-01-01T' + time + ':00+05:30');
      await field('Your food request').fill(message);
      await press(button('Send'));
    };
    const history = async () =>
      (await context.request.get(origin + '/api/genie/history')).json();
    const periods = [
      [
        '08:00',
        'Suggest dinner',
        'dinner options first',
        'Veg Dum Biryani',
        'Paneer Biryani',
      ],
      ['12:30', 'Suggest a meal', 'lunch time', 'Veg Dum Biryani', 'Veg Thali'],
      ['17:00', 'Suggest a meal', 'snack time', 'Dabeli', 'Pani Puri'],
      [
        '20:00',
        'Suggest a meal',
        'dinner time',
        'Veg Dum Biryani',
        'Paneer Biryani',
      ],
      [
        '08:00',
        'Suggest a meal',
        'breakfast time',
        'Mysore Masala Dosa',
        'Rava Upma',
      ],
    ];
    const weatherCases = [
      [
        '20:00',
        'Suggest a meal',
        'dinner time',
        'Veg Dum Biryani',
        'Paneer Biryani',
      ],
      [
        '20:00',
        'Suggest something for this weather',
        'Rain reported',
        'Millet Khichdi',
        'Veg Dum Biryani',
        'rain',
      ],
    ];
    let lookups = 0;
    let condition;
    app.get(WeatherService).forCity = async (city) => {
      assert.equal(city, 'Mumbai');
      lookups++;
      return condition;
    };
    const credit = chat.getByRole('link', { name: 'Weather by Open-Meteo' });
    for (const [time, message, lead, first, second, hint] of checkWeather
      ? weatherCases
      : periods) {
      condition = hint;
      await send(time, message);
      await chat.getByText(new RegExp(lead + ' in Mumbai')).waitFor();
      const cards = chat.getByRole('list', { name: 'Dish suggestions' }).last();
      await cards
        .getByRole('button', { name: new RegExp('^Add 1 × ' + first) })
        .first()
        .waitFor();
      assert(
        (await cards.getByRole('listitem').first().innerText()).includes(first),
      );
      assert(
        (await cards.getByRole('listitem').nth(1).innerText()).includes(second),
      );
      assert.equal(await credit.count(), hint ? 1 : 0);
      await fits();
    }
    const before = await history();
    assert.equal(before.cart.total, 0);
    assert.equal(before.pending, null);
    const second = before.turns.at(-1).dishes[1];
    condition = undefined;
    const later = checkWeather ? '08:00' : '20:00';
    clock.now = () => new Date('2026-01-02T' + later + ':00+05:30');
    await page.reload();
    if (checkWeather) {
      await chat.getByText(/Rain reported in Mumbai/).waitFor();
      assert.equal(
        await credit.getAttribute('href'),
        'https://open-meteo.com/',
      );
    } else await chat.getByText(/breakfast time in Mumbai/).waitFor();
    await send(later, 'Second one');
    await button('Place order · ₹' + second.price).waitFor();
    const preview = await history();
    assert.equal(preview.cart.items[0].dish_id, second.id);
    assert.equal(preview.cart.items[0].quantity, 1);
    assert.equal(preview.pending.status, 'PREVIEW');
    await press(button('Decline'));
    await chat.getByText(/No order placed/).waitFor();
    assert.equal((await history()).pending, null);
    if (checkWeather) assert.equal(lookups, 2);
    await fits();
    await signOut();
    await context.close();
    assert.deepEqual(errors, []);
    console.log(
      (mobile ? 'Mobile Chrome emulation' : 'Desktop Chrome') +
        (checkWeather
          ? ' weather journey passed. Selected'
          : ' meal periods passed. Selected'),
      second.id,
      second.price,
    );
    return;
  }
  await field('City').selectOption('Bengaluru');
  await field('Delivery address').fill('12 Sample Street');
  await press(page.getByText('Vegetarian', { exact: true }));
  if (process.argv.includes('--voice')) {
    await field('Default budget per order').fill('1000');
    await press(button('Save and continue'));
    await page.getByText('₹1,000 per order').waitFor();
    await verifyVoice({ page, button, press, field, fits });
    await signOut();
    await context.close();
    assert.deepEqual(errors, []);
    console.log(
      (mobile ? 'Mobile Chrome emulation' : 'Desktop Chrome') +
        ' voice journey passed with simulated speech events',
    );
    return;
  }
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

  // Two orders outside chat should still establish a usual for this account.
  const post = async (path, data = {}) => {
    const response = await context.request.post(origin + '/api/' + path, {
      data,
    });
    assert.equal(response.status(), 200);
    return response.json();
  };
  for (let i = 0; i < 2; i++) {
    await post('cart/items', { dish_id: 'D0003' });
    const { confirmation_id } = await post('orders/preview');
    assert.equal((await post('orders', { confirmation_id })).status, 'PLACED');
  }
  await field('Your food request').fill('My usual from Chaat Hub');
  await press(button('Send'));
  const reason = chat.getByText(/in 2 orders/);
  await reason.waitFor();
  assert.equal(await approve.count(), 0);
  await page.reload();
  await reason.waitFor();
  await press(button('Add 1 × Rava Upma from Chaat Hub 1'));
  await press(button('Place order · ₹343'));
  await chat.getByText('Live', { exact: true }).waitFor();
  await edit();
  await press(field('Tree nuts'));
  await press(button('Save changes'));
  await field('Your food request').fill('Order my usual');
  await press(button('Send'));
  await chat.getByText(/previous order listed tree nut/i).waitFor();
  await button('Show alternatives').waitFor();
  assert.equal(await approve.count(), 0);
  assert.equal(
    (await (await context.request.get(origin + '/api/cart')).json()).total,
    0,
  );
  // A higher saved limit makes the stricter Hinglish request observable.
  await edit();
  await press(field('Peanuts'));
  await press(field('Tree nuts'));
  await field('Default budget per order').fill('1000');
  await press(button('Save changes'));
  const send = async (message) => {
    await field('Your food request').fill(message);
    await press(button('Send'));
  };
  await send('₹600 ke andar idli dikhao, peanuts nahi chahiye');
  await chat.getByText(/Kaunsa chahiye/).waitFor();
  await page.reload();
  await chat.getByText(/Kaunsa chahiye/).waitFor();
  await send('Dusra wala add karo');
  await button('Place order · ₹286').waitFor();
  await send('Do kar do');
  await button('Place order · ₹572').waitFor();
  await fits();
  await send('Teen kar do');
  await chat.getByText(/₹858.*₹600/).waitFor();
  assert.equal(await approve.count(), 0);
  await send('checkout');
  await button('Place order · ₹572').waitFor();
  await send('Haan');
  await chat.getByText(/approve karne ke liye/).waitFor();
  assert.equal(await approve.count(), 0);
  await send('checkout');
  await button('Place order · ₹572').waitFor();
  await send('Nahi, rehne do');
  await chat.getByText(/Theek hai, order place nahi hua/).waitFor();
  assert.equal(await approve.count(), 0);
  const state = await (
    await context.request.get(origin + '/api/genie/history')
  ).json();
  assert.equal(state.pending, null);
  assert.equal(state.constraints.max, 600);
  assert.deepEqual(state.constraints.excluded, ['peanut']);
  assert.equal(state.cart.total, 572);
  assert.equal(state.cart.items[0].dish_id, 'D0013');
  assert.equal(state.cart.items[0].quantity, 2);
  assert.equal(
    state.turns.filter((turn) => turn.status === 'PLACED').length,
    2,
  );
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
  app.get(WeatherService).forCity = async () => undefined;
  const clock =
    checkWeather || process.argv.includes('--meal-time')
      ? app.get(MealClock)
      : undefined;
  if (process.argv.includes('--screenshots')) {
    const { captureDemo } = await import('./capture-demo.mjs');
    await captureDemo(browser, origin, app.get(Database).db);
  } else if (starter !== undefined) {
    if (offlineSpicy) app.get(GeminiService).turn = spicyTurn;
    await verifyStarter(
      browser,
      origin,
      app.get(Database).db,
      starter,
      offlineSpicy,
    );
  } else if (process.argv.includes('--recovery')) {
    for (const mobile of [false, true])
      await verifyRecovery(
        browser,
        origin,
        app.get(Database).db,
        app.get(CartService),
        mobile,
      );
  } else if (process.argv.includes('--demo')) {
    await verifyDemo(browser, origin, app.get(Database).db);
  } else if (process.argv.includes('--group')) {
    await verifyGroup(browser, origin, app.get(Database).db);
  } else
    for (const mobile of [false, true]) {
      const email = randomUUID() + '@example.com';
      try {
        await journey(browser, mobile, email, clock);
      } finally {
        await app.get(Database).db.delete(user).where(eq(user.email, email));
      }
    }
} finally {
  await browser?.close();
  await app.close();
}
