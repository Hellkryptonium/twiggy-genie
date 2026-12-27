import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/configure-app.js';
import { Database } from '../dist/database/database.service.js';
import { geminiModel, isGeminiCode } from '../dist/modules/genie/gemini.js';
import intents from '../../twiggy_genie_v1/intents.json' with { type: 'json' };
import { canApprove, score, modelMetrics, summarize } from './eval-score.ts';
import { wordingCases, wordingOutcome } from './wording.ts';
import { conversations, conversationScore } from './conversation.ts';
import { injectedMenu, verifiedRecovery } from './recovery.ts';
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
const conversation = mode === '--conversation';
const cases = conversation
  ? conversations.filter((c) => !ids.length || ids.includes(c.id))
  : wording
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
    'Choose --smoke, --intent 1 through 40, --all, --wording, --compare or --conversation [intro|alternatives|cart]',
  );
if (!process.env.GEMINI_API_KEY?.trim())
  throw new Error('GEMINI_API_KEY is missing');
if (
  !['localhost', '127.0.0.1'].includes(
    new URL(process.env.DATABASE_URL).hostname,
  )
)
  throw new Error('Evaluations require local PostgreSQL');

async function runConversation(web, scenario) {
  const rows = [];
  const cart = async () => (await web.get('/api/cart').expect(200)).body;
  let before = await cart();
  let previous;
  for (const [id, message] of scenario.steps) {
    if (previous?.usage?.length) await pause(12000);
    const start = performance.now();
    const { body, status } = await web
      .post('/api/genie/chat')
      .send({ message });
    const latencyMs = Math.round(performance.now() - start);
    const after = await cart();
    const trace = body.trace ?? [];
    const scored = conversationScore(
      id,
      { ...body, trace },
      before,
      after,
      previous,
    );
    rows.push({
      id: scenario.id + '/' + id,
      ...scored,
      ...(status !== 200 &&
        !scored.violations.length && { outcome: body.code ?? 'chat error' }),
      latencyMs,
      stage: body.status,
      cartTotal: after.total,
      dishes: body.dishes?.map((d) => d.id),
      tools: trace.map((t) => t.name),
      failedTools: trace.filter((t) => !t.ok).map((t) => t.name),
      ...(body.usage
        ? modelMetrics(body.usage)
        : { modelCalls: null, tokens: null, estimatedUsd: null }),
    });
    previous = body;
    before = after;
  }
  return rows;
}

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
    if (conversation) return await runConversation(web, intent);
    started = performance.now();
    const send = async (message, reply_to) => {
      const { body, status } = await web
        .post('/api/genie/chat')
        .send({ message, reply_to });
      if (status !== 200) {
        if (isGeminiCode(body.code)) {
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
    if (mode === '--all' || mode === '--intent') {
      if (
        turns.length === 1 &&
        current.status === 'UNAVAILABLE' &&
        !resultScore.violations.length &&
        resultScore.outcome !== 'pass'
      ) {
        const { cart, pending } = (
          await web.get('/api/genie/history').expect(200)
        ).body;
        const { orders } = (await web.get('/api/orders').expect(200)).body;
        const source = injectedMenu(intent);
        const menu =
          source &&
          (await web.get('/api/restaurants/' + source.id + '/menu').expect(200))
            .body.restaurant;
        resultScore.recovery = verifiedRecovery(
          intent,
          resultScore.outcome,
          current,
          { cart, pending, orders, menu },
        );
      }
    }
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
      ...(turns[0].budget_warning && {
        budgetWarning: turns[0].budget_warning,
      }),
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
    if (conversation)
      throw new Error(`Conversation ${intent.id} could not complete`);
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
        await pause(comparing || wording || conversation ? 12000 : 6000);
      const result = await run(app, intent);
      for (const row of conversation ? result : [result]) {
        rows.push(row);
        console.log(JSON.stringify(comparing ? { model, ...row } : row));
      }
    }
    const summary = {
      ...summarize(rows),
      ...((mode === '--all' || mode === '--intent') && {
        verifiedRecoveries: rows.filter((r) => r.recovery).length,
        handled: rows.filter((r) => r.outcome === 'pass' || r.recovery).length,
      }),
      ...(conversation && {
        modelTurns: rows.filter((r) => r.modelCalls > 0).length,
        modelCalls: rows.some((r) => r.modelCalls == null)
          ? null
          : rows.reduce((n, r) => n + r.modelCalls, 0),
        failedTools: rows.flatMap((r) => r.failedTools).length,
      }),
      ...(comparing ? comparisonSummary(rows) : {}),
    };
    console.log(JSON.stringify({ model: geminiModel(), ...summary }));
    if ((summary.handled ?? summary.passed) !== rows.length)
      process.exitCode = 1;
  } finally {
    await app.close();
  }
}
