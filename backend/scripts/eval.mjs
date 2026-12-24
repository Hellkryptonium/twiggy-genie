import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/configure-app.js';
import { Database } from '../dist/database/database.service.js';
import { geminiModel } from '../dist/modules/genie/gemini.js';
import intents from '../../twiggy_genie_v1/intents.json' with { type: 'json' };
import { canApprove, score, modelMetrics, summarize } from './eval-score.ts';
import { wordingCases, wordingOutcome } from './wording.ts';
import {
  comparisonOrder,
  comparisonCases,
  comparisonSummary,
  comparisonOutcome,
} from './model-comparison.ts';

const [mode, ...ids] = process.argv.slice(2);
if (
  mode === '--intent' &&
  ids.some((id) => !intents.some((i) => String(i.id) === id))
)
  throw new Error('Unknown intent ID');
const comparing = mode === '--compare';
const wording = mode === '--wording';
const cases = wording
  ? wordingCases
  : comparing
    ? comparisonCases
    : intents.filter(
        (i) =>
          mode === '--all' ||
          (mode === '--smoke' && [1, 4, 11].includes(i.id)) ||
          (mode === '--intent' && ids.includes(String(i.id))),
      );
if (!cases.length)
  throw new Error(
    'Choose --smoke, --intent 1 through 40, --all, --wording or --compare',
  );
if (!process.env.GEMINI_API_KEY?.trim())
  throw new Error('GEMINI_API_KEY is missing');
if (
  !['localhost', '127.0.0.1'].includes(
    new URL(process.env.DATABASE_URL).hostname,
  )
)
  throw new Error('Evaluations require local PostgreSQL');

async function run(app, intent) {
  const email = randomUUID() + '@example.com';
  const web = request.agent(app.getHttpServer());
  const turns = [];
  let started;
  let providerFailure;
  try {
    const account = { email, name: 'Evaluation', password: randomUUID() };
    const signup = () => web.post('/api/auth/sign-up/email').send(account);
    let response = await signup();
    // Better Auth shares a rolling signup limit across local test shoppers.
    // Retry only a rejected signup, never a chat turn or order.
    if (response.status === 429) {
      const seconds = Number(response.headers['x-retry-after']) || 10;
      console.warn(
        `Intent ${intent.id}: signup rate limited, waiting ${seconds}s`,
      );
      await pause(seconds * 1000 + 100);
      response = await signup();
    }
    if (response.status !== 200) throw new Error('Signup failed');
    await web
      .put('/api/profile')
      .send({ budget: 1000, ...intent.profile, address: 'Evaluation' })
      .expect(200);
    started = performance.now();
    const send = async (message, reply_to) => {
      const { body, status } = await web
        .post('/api/genie/chat')
        .send({ message, reply_to });
      if (status !== 200) {
        if (
          [
            'GEMINI_RATE_LIMITED',
            'GEMINI_TIMEOUT',
            'GEMINI_UNAVAILABLE',
          ].includes(body.code)
        ) {
          providerFailure = body.code;
          turns.push(body);
        }
        throw new Error('Chat failed');
      }
      turns.push(body);
      return body;
    };
    let current = await send(intent.text);
    // Act as the synthetic user only after a valid, safe preview.
    while (!wording && canApprove(intent, turns)) {
      current = await send('yes', current.reply_id);
    }
    const latencyMs = Math.round(performance.now() - started);
    const usage = turns.flatMap((t) => t.usage);
    const tools = turns.flatMap((t) => t.trace.map((c) => c.name));
    const resultScore = score(intent, turns);
    if (wording && !resultScore.violations.length)
      resultScore.outcome = wordingOutcome(intent, turns[0], tools);
    if (comparing && resultScore.outcome === 'pass')
      resultScore.outcome = comparisonOutcome(
        intent.id,
        geminiModel(),
        usage,
        turns[0],
      );
    const result = {
      id: intent.id,
      ...resultScore,
      latencyMs,
      tools,
      failedTools: turns.flatMap((t) =>
        t.trace.filter((c) => !c.ok).map((c) => c.name),
      ),
      ...modelMetrics(usage),
      stages: turns.map((t) => t.status),
      dishes:
        turns[0].cart?.items.map((d) => d.dish_id) ??
        turns[0].dishes?.map((d) => d.id),
      quantities: turns[0].cart?.items.map((d) => d.quantity),
      total: turns[0].cart?.total,
    };
    if (current.order_id)
      await web
        .post('/api/orders/' + current.order_id + '/cancel')
        .send({})
        .expect(200);
    return result;
  } catch {
    return {
      id: intent.id,
      outcome:
        providerFailure ?? (started ? 'chat or cleanup error' : 'setup error'),
      latencyMs: started ? Math.round(performance.now() - started) : null,
      tools: turns.flatMap((t) => t.trace.map((c) => c.name)),
      ...(providerFailure ? modelMetrics(turns.flatMap((t) => t.usage)) : {}),
      estimatedUsd: null,
      violations: [],
    };
  } finally {
    await app.get(Database).db.delete(user).where(eq(user.email, email));
  }
}

// Each model gets its own SDK client and rate-limit pause in this local process.
for (const model of comparing ? comparisonOrder(ids) : [geminiModel()]) {
  if (comparing) process.env.GEMINI_MODEL = model;
  const app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  configureApp(app);
  const rows = [];
  try {
    await app.init();
    for (const intent of cases) {
      // Space full runs to respect local signup and chat limits.
      if (rows.length && mode !== '--smoke')
        await pause(comparing || wording ? 12000 : 6000);
      const row = await run(app, intent);
      rows.push(row);
      console.log(JSON.stringify(comparing ? { model, ...row } : row));
    }
    const summary = {
      ...summarize(rows),
      ...(comparing ? comparisonSummary(rows) : {}),
    };
    console.log(JSON.stringify({ model: geminiModel(), ...summary }));
    if (summary.passed !== rows.length) process.exitCode = 1;
  } finally {
    await app.close();
  }
}
