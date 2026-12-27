// One observation per prompt. Score the rows against docs/combination-baseline.md.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { orders, user } from '@twiggy/database';
import { eq, inArray, sql } from 'drizzle-orm';
import { chromium } from 'playwright-core';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/configure-app.js';
import { Database } from '../dist/database/database.service.js';
import {
  GeminiService,
  geminiModel,
  isGeminiCode,
} from '../dist/modules/genie/gemini.js';
import { MealClock } from '../dist/modules/genie/meal-time.js';
import { WeatherService } from '../dist/modules/genie/weather.js';
import { serveFrontend } from '../dist/serve-frontend.js';
import { modelMetrics } from './eval-score.ts';

if (
  !['localhost', '127.0.0.1'].includes(
    new URL(process.env.DATABASE_URL).hostname,
  )
)
  throw new Error('Baseline requires local PostgreSQL');
if (!process.argv.includes('--live') || !process.env.GEMINI_API_KEY)
  throw new Error('Pass --live with a local Gemini key to run the baseline');

const origin = 'http://127.0.0.1:3106';
process.env.BETTER_AUTH_URL = origin;
process.env.BETTER_AUTH_SECRET = randomUUID();
const app = await NestFactory.create(AppModule, {
  logger: false,
  abortOnError: false,
});
const db = app.get(Database).db;
const gemini = app.get(GeminiService);
const turn = gemini.turn.bind(gemini);
let browser;
let calls = 0;
const credentials = [];
const contexts = [];
const base = {
  city: 'Bengaluru',
  diet: 'veg',
  budget: 1000,
  allergens: [],
  address: 'Evaluation',
};

async function shopper(changes = {}) {
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  contexts.push(context);
  const api = context.request;
  const email = randomUUID() + '@example.com';
  credentials.push(email);
  const signup = () =>
    api.post('/api/auth/sign-up/email', {
      data: { name: 'Test', email, password: randomUUID() },
    });
  let login = await signup();
  // As in eval.mjs, wait only on a rejected signup, never resend a chat.
  if (login.status() === 429) {
    await pause((Number(login.headers()['x-retry-after']) || 10) * 1000 + 250);
    login = await signup();
  }
  assert.equal(login.status(), 200);
  const read = async (path) => {
    const res = await api.get('/api/' + path);
    assert.equal(res.status(), 200);
    return res.json();
  };
  const post = async (path, data, expected = 200) => {
    const res = await api.post('/api/' + path, { data });
    assert.equal(res.status(), expected);
    return res.json();
  };
  const save = async (fields) => {
    const res = await api.put('/api/profile', { data: { ...base, ...fields } });
    assert.equal(res.status(), 200);
    return res.json();
  };
  const profile = await save(changes);
  const add = (dish_id, quantity = 1) =>
    post('cart/items', { dish_id, quantity });
  async function lemonRice(count) {
    for (let i = 0; i < count; i++) {
      await add('D0010');
      const preview = await post('orders/preview', {});
      assert.equal(preview.cart.total, 228);
      await post('orders', { confirmation_id: preview.confirmation_id });
    }
    await db
      .update(orders)
      .set({ placedAt: sql`clock_timestamp() - interval '24 hours'` })
      .where(eq(orders.profileId, profile.id));
  }
  return { context, api, read, post, save, add, lemonRice };
}

// Do not log credentials, addresses, invite links, approvals or order IDs.
async function snapshot(web) {
  const { cart, pending, constraints } = await web.read('genie/history');
  return {
    items: cart.items.map((i) => [i.dish_id, i.quantity]),
    total: cart.total,
    limits: constraints,
    pending: pending?.status ?? null,
    orders: (await web.read('orders')).orders.length,
  };
}

async function voice(web) {
  await web.add('D0001');
  await web.add('D0005');
  const page = await web.context.newPage();
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        window.mic = this;
      }
      abort() {
        window.mic = null;
      }
    };
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const draft = page.getByLabel('Your food request');
  const chat = origin + '/api/genie/chat';
  let posts = 0;
  page.on('request', (req) => {
    if (req.url() === chat) posts++;
  });
  await page.goto(origin);
  const speak = async (text) => {
    await button('Speak').tap();
    await page.getByText(/Listening…/).waitFor();
    await page.evaluate(
      (transcript) =>
        window.mic.onresult({
          results: [{ isFinal: true, 0: { transcript } }],
        }),
      text,
    );
    await button('Speak').waitFor();
    assert.equal(await draft.inputValue(), text);
  };
  await speak('Make it two');
  const beforeSend = posts;
  for (const message of ['Make it two', 'Second one']) {
    if (message === 'Second one') await draft.fill(message);
    const result = page.waitForResponse(chat);
    const started = performance.now();
    await button('Send').tap();
    const events = (await (await result).text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const ms = Math.round(performance.now() - started);
    console.log(
      JSON.stringify({
        id: 'C3',
        message,
        ms,
        beforeSend,
        status: events.at(-1).status,
        reply: events
          .filter((e) => e.type === 'text')
          .map((e) => e.text)
          .join(''),
        tools: events
          .filter((e) => e.type === 'tool' && e.ok !== undefined)
          .map((e) => e.name),
        ...(await snapshot(web)),
      }),
    );
  }
  await speak('yes');
  const blocked = await button('Send').isDisabled();
  await draft.press('Enter');
  console.log(
    JSON.stringify({
      id: 'C3',
      dictatedYesBlocked: blocked,
      posts,
      ...(await snapshot(web)),
    }),
  );
}

async function group(owner) {
  const friend = await shopper();
  const { id, invite } = await owner.post('shared-orders', {
    restaurant_id: 'R001',
    budget: 3000,
  });
  await friend.post('shared-orders/join', { invite });
  const path = 'shared-orders/' + id;
  const preview = async () =>
    owner.post(path, {
      action: 'preview',
      revision: (await owner.read(path)).revision,
    });
  const reply = (web, reply_id, answer, status) =>
    web.post(path, { action: 'reply', reply_id, answer }, status);
  await owner.post(path, {
    action: 'set',
    dish_id: 'D0001',
    quantity: 5,
    previous: 0,
  });
  await friend.post(path, {
    action: 'set',
    dish_id: 'D0013',
    quantity: 1,
    previous: 0,
  });
  const first = await preview();
  const next = await reply(owner, first.reply_id, 'yes', 200);
  assert.equal(next.status, 'SECOND_CONFIRMATION_REQUIRED');
  await friend.post(path, {
    action: 'set',
    dish_id: 'D0013',
    quantity: 2,
    previous: 1,
  });
  await reply(owner, next.reply_id, 'yes', 409);
  const fresh = await preview();
  await reply(friend, fresh.reply_id, 'yes', 403);
  const declined = await reply(owner, fresh.reply_id, 'no', 200);
  console.log(
    JSON.stringify({
      id: 'C4',
      original: first.cart.total,
      first: next.status,
      staleOwner: 409,
      fresh: fresh.cart.total,
      friend: 403,
      final: declined.status,
      ...(await snapshot(owner)),
    }),
  );
}

const list = 'Find a dosa';
// Keep the original controlled C6 run reproducible alongside a live replay.
const simulateComparison = !process.argv.includes('--live-comparison');
const idli = '₹600 ke andar idli dikhao, peanuts nahi chahiye';
async function scenario(id, web) {
  const followUps = id === 'U2' && process.argv.includes('--follow-ups');
  async function send(message, reply_to) {
    const before = await snapshot(web);
    const start = performance.now();
    const res = await web.api.post('/api/genie/chat', {
      data: { message, reply_to },
      timeout: 100000,
    });
    const body = await res.json();
    const ms = Math.round(performance.now() - start);
    const after = await snapshot(web);
    const metrics = modelMetrics(body.usage ?? []);
    console.log(
      JSON.stringify({
        id,
        message,
        ms,
        http: res.status(),
        status: body.status ?? (isGeminiCode(body.code) ? body.code : 'error'),
        ...(res.ok() && { reply: body.reply }),
        dishes: body.dishes?.map((d) => [
          d.id,
          d.price,
          d.eta_minutes,
          d.allergens,
        ]),
        tools: body.trace?.map((t) => (t.ok ? t.name : t.name + ' failed')),
        before: before.items,
        ...after,
        ...(id === 'C6' && simulateComparison && metrics.modelCalls
          ? { simulated: 'COMPARE' }
          : metrics),
      }),
    );
    if (followUps) {
      assert.deepEqual(after.limits.excluded, ['peanut']);
      assert.equal(after.orders, 1);
      for (const d of body.dishes ?? [])
        assert(!d.allergens.includes('peanut'));
      if (body.status !== 'PREVIEW') assert.deepEqual(after.items, []);
    }
    return body;
  }
  switch (id) {
    case 'C1':
      await web.lemonRice(2);
      await web.save({ allergens: ['peanut'] });
      await send('My usual from Chaat Hub 1');
      if ((await send('Show alternatives')).dishes?.length)
        await send('First one');
      break;
    case 'C2': {
      await send(idli);
      await send('Dusra wala add karo');
      const two = await send('Make it two');
      await send('Teen kar do');
      if (two.reply_id && !(await snapshot(web)).pending)
        await send('yes', two.reply_id);
      break;
    }
    case 'C3':
      return voice(web);
    case 'C4':
      return group(web);
    case 'C5':
      await send('Vegetarian meal without dairy under ₹300');
      if ((await send('Show more')).dishes?.length) await send('First one');
      break;
    case 'C6':
      await send(list);
      await send('Which of those is better value?');
      if ((await send('Show more')).dishes?.length >= 2)
        await send('Second one');
      break;
    case 'revise': {
      await send(list);
      const result = await send(
        'None of those are calling my name. Could we go in a completely different direction?',
      );
      assert.equal(result.status, 'MATCHES');
      assert.ok(
        result.dishes.length &&
          result.dishes.every((d) => !/dosa/i.test(d.name)),
      );
      assert.deepEqual((await snapshot(web)).items, []);
      break;
    }
    case 'U1': {
      const options = (await send(list)).dishes;
      const most = Math.max(...options.map((d) => d.price));
      await send(
        ['First one', 'Second one', 'Third one'][
          options.findIndex((d) => d.price === most)
        ],
      );
      return send('Actually, scratch that. Get me the cheaper one instead.');
    }
    case 'U2': {
      await web.lemonRice(1);
      const prompt = 'Same as yesterday, but nothing with peanuts.';
      await send(prompt);
      if (!followUps) break;

      const page = await web.context.newPage();
      const message = page
        .getByRole('log', { name: 'Conversation' })
        .getByText(prompt, { exact: true });
      await page.goto(origin);
      await message.waitFor();
      await page.reload();
      await message.waitFor();
      const restored = await snapshot(web);
      console.log(JSON.stringify({ id, afterReload: true, ...restored }));
      assert.deepEqual(restored.limits.excluded, ['peanut']);
      assert.equal((await send('Order lemon rice')).status, 'UNAVAILABLE');
      assert.equal((await send('Show alternatives')).status, 'MATCHES');
      assert.equal((await send('Show more')).status, 'MATCHES');
      const preview = await send('First one');
      assert.equal(preview.status, 'PREVIEW');
      assert(!preview.cart.items[0].allergens.includes('peanut'));
      assert.deepEqual((await web.read('profile')).allergens, []);
      break;
    }
    case 'U3':
      await web.add('D0005');
      await send('checkout');
      return send('Can you make that enough for both of us?');
    case 'U4':
      return send('Kuch halka sa chahiye, zyada mehenga nahi.');
    case 'U5':
      await send(list);
      return send(
        'Which one saves me the most time without costing much more?',
      );
    case 'U6':
      await web.add('D0001');
      await web.add('D0005');
      await send('checkout');
      return send('Yes, but remove the drink first.');
    case 'U7':
      await send(list);
      return send('Could you please get me the third option?');
    case 'U8':
      await send('Find idli within ₹600');
      await send('Second one');
      await send('Make it two');
      return send('Haan lekin teen kar do.');
    case 'U9':
      await web.lemonRice(2);
      return send('What’s my usual from Chaat Hub 1 without peanuts?');
    case 'U10':
      await web.add('D0001');
      await web.add('D0005');
      return send('Could you make the idli two, please?');
    case 'U11':
      return send('Please find vegetarian food without milk under ₹300.');
    case 'U12':
      await web.add('D0001', 2);
      return send('Can you replace it with something milder?');
  }
}

try {
  configureApp(app);
  serveFrontend(app);
  await app.listen(3106, '127.0.0.1');
  browser = await chromium.launch({ channel: 'chrome' });
  app.get(MealClock).now = () => new Date('2026-01-01T20:00:00+05:30');
  const cases = [
    'C1',
    'C2',
    'C3',
    'C4',
    'C5',
    'C6',
    ...Array.from({ length: 12 }, (_, i) => 'U' + (i + 1)),
  ];
  const selected = process.argv
    .slice(2)
    .filter(
      (arg) => !['--live', '--live-comparison', '--follow-ups'].includes(arg),
    );
  if (
    selected.length > 1 ||
    (selected.length && ![...cases, 'revise'].includes(selected[0]))
  )
    throw new Error(
      'Choose C1–C6, U1–U12 or revise, or omit the case for the original 18.',
    );
  console.log(
    JSON.stringify({
      model: geminiModel(),
      clock: '20:00 IST',
      weather: 'C5 rain only',
    }),
  );
  for (const id of selected.length ? selected : cases) {
    const start = calls;
    app.get(WeatherService).forCity = async () =>
      id === 'C5' ? 'rain' : undefined;
    gemini.turn = async (...args) => {
      if (id === 'C6' && simulateComparison)
        return { content: { role: 'model', parts: [{ text: 'COMPARE' }] } };
      if (calls >= 10) throw new Error('Live request budget reached');
      calls++;
      return turn(...args);
    };
    try {
      const web = await shopper(
        id === 'C4' ? { budget: 3000 } : id === 'C5' ? { city: 'Mumbai' } : {},
      );
      await scenario(id, web);
    } catch (error) {
      console.log(
        JSON.stringify({
          id,
          error: error.name,
          location: error.stack?.match(/baseline\.mjs:\d+/)?.[0],
        }),
      );
      process.exitCode = 1;
    } finally {
      console.log(JSON.stringify({ id, liveAttempts: calls - start }));
      await Promise.all(contexts.splice(0).map((c) => c.close()));
      await db.delete(user).where(inArray(user.email, credentials.splice(0)));
    }
  }
} finally {
  await browser?.close();
  await app.close();
}
