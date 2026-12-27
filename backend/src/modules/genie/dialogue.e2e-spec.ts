import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../app.module.js';
import { configureApp } from '../../configure-app.js';
import { Database } from '../../database/database.service.js';
import { GeminiService } from './gemini.js';
import type { Choice } from './request.js';

describe('Conversation through the chat API', () => {
  let app: INestApplication;
  let web: ReturnType<typeof request.agent>;
  let profileId: string;
  const email = randomUUID() + '@example.com';
  const model = vi.fn();
  const send = async (message: string, reply_to?: string) =>
    (await web.post('/api/genie/chat').send({ message, reply_to }).expect(200))
      .body;
  const respond = (text: string) =>
    model.mockResolvedValueOnce({
      content: {
        role: 'model',
        parts: [{ thought: true, text: 'private reasoning' }, { text }],
      },
      model: 'test',
      latencyMs: 1,
    });
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiService)
      .useValue({ turn: model })
      .compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    web = request.agent(app.getHttpServer());
    await web
      .post('/api/auth/sign-up/email')
      .send({ name: 'Test', email, password: randomUUID() })
      .expect(200);
    const profile = await web
      .put('/api/profile')
      .send({
        city: 'Delhi',
        diet: 'nonveg',
        budget: 300,
        allergens: ['gluten', 'tree_nut', 'dairy'],
        address: 'Private street',
      })
      .expect(200);
    profileId = profile.body.id;
  });
  beforeEach(async () => {
    model.mockReset();
    // Reset the fixture without using a shopper's chat turn for test setup.
    await web
      .delete('/api/genie/history')
      .set('X-Profile-Id', profileId)
      .expect(204);
  });
  afterAll(async () => {
    try {
      await app.get(Database).db.delete(user).where(eq(user.email, email));
    } finally {
      await app.close();
    }
  });

  it('answers common introductions, help and a meal follow-up without model calls', async () => {
    expect((await send('Hey, who are you?')).reply).toContain('Twiggy Genie');
    const help = await send('What can you help me with?');
    expect(help).toMatchObject({ status: 'CHAT', usage: [], trace: [] });
    expect(help.reply).toMatch(/find dishes.*edit your cart/i);
    const question = await send('something nice');
    expect(question.status).toBe('CLARIFY');
    expect(question.reply).toMatch(/₹300.*Delhi.*meal.*dessert/);
    expect(question.reply.match(/\?/g)).toHaveLength(1);
    const follow = await send(
      'I’m torn, can you ask me one question to help me decide?',
    );
    expect(follow.status).toBe('CLARIFY');
    expect(follow.trace).toEqual([]);
    expect(follow.reply.match(/\?/g)).toHaveLength(1);
    const meal = await send('A meal, please');
    expect(meal.status).toBe('MATCHES');
    expect(meal.trace).toEqual([{ name: 'search_restaurants', ok: true }]);
    expect((await web.get('/api/cart')).body.items).toEqual([]);
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps one safe question and answers unfamiliar wording from the current profile', async () => {
    const question = 'Would you prefer something light or filling?';
    respond(question);
    const result = await send(
      'I’m undecided, but keep it under 250 and no soy',
    );
    expect(result).toMatchObject({
      reply: question,
      status: 'CLARIFY',
      trace: [],
    });
    expect(result.usage).toHaveLength(1);
    respond('PREFERENCES');
    const prefs = await send('Remind me what you’re filtering out');
    expect(prefs.reply).toMatch(/₹249.*gluten.*tree nut.*dairy.*soy/);
    expect(prefs.reply).not.toMatch(
      /Private street|private reasoning|PREFERENCES/,
    );
    expect(model.mock.calls[1][0][1].parts[0].text).toBe(question);
    expect(model).toHaveBeenCalledTimes(2);
  });

  it('keeps a greeting with a food request on the tool path and rejects invented facts', async () => {
    respond(
      'Your order is confirmed. Spicy Paneer costs ₹1 and contains no dairy. Would you like it?',
    );
    const result = await send('Hello, find me something crunchy');
    expect(result.status).toBe('CLARIFY');
    expect(result.reply).not.toMatch(/order|₹1|paneer|dairy|private/i);
    expect(result.reply.match(/\?/g)).toHaveLength(1);
    expect(model).toHaveBeenCalledTimes(1);
    expect((await web.get('/api/cart')).body.total).toBe(0);
  });

  it('compares the displayed cards and preserves their numbering through selection', async () => {
    const { dishes }: { dishes: Choice[] } = await send('Kung Pao Chicken');
    expect(dishes).toHaveLength(3);
    for (const dish of dishes) expect(dish.name).toMatch(/^Kung Pao Chicken/);
    // The ranking can change. Check the answer against the page the shopper saw.
    const minutes = dishes.map((dish) => dish.eta_minutes);
    const prices = dishes.map((dish) => dish.price);
    const fastest = Math.min(...minutes);
    const cheapest = Math.min(...prices);
    const speed = `option ${minutes.indexOf(fastest) + 1} was the quickest at ${fastest} min`;
    const cost = `option ${prices.indexOf(cheapest) + 1} cost the least at ₹${cheapest}`;
    const rush = await send(
      'I’m in a rush, which of those would reach me first?',
    );
    expect(rush.reply).toContain(speed);
    expect(rush.usage).toEqual([]);
    expect(rush.trace).toEqual([]);
    respond('COMPARE');
    const question = await send('Which of those is better value?');
    expect(question.reply).toContain(cost);
    expect(question.reply).toContain(speed);
    expect(question.trace).toEqual([]);
    const selected = await send('second one');
    expect(selected.cart.items[0].dish_id).toBe(dishes[1].id);
    expect(selected.cart.total).toBe(dishes[1].price);
    expect(selected.status).toBe('PREVIEW');
    expect(model).toHaveBeenCalledTimes(1);
    await web.delete('/api/cart/items/' + dishes[1].id).expect(200);
  });

  it('keeps the declined cart until the shopper selects a cheaper replacement at the same restaurant', async () => {
    // Choose the ₹277 Royal Point listing explicitly, wherever it appears.
    const first = await send('Kung Pao Chicken');
    const page = first.dishes.some((dish: Choice) => dish.id === 'D0064')
      ? first
      : await send('Show more');
    expect(page.dishes).toContainEqual(
      expect.objectContaining({ id: 'D0064', price: 277 }),
    );
    const selected = await send('Add D0064');
    expect(selected.status).toBe('PREVIEW');
    const declined = await send('no', selected.reply_id);
    expect(declined.reply).toMatch(/₹23.*₹300/);
    expect(declined.reply).toMatch(/\d+(?:\.\d)? rating/);
    expect(declined.status).toBe('CLARIFY');
    expect(declined.dishes).toHaveLength(1);
    expect(declined.dishes[0].restaurant_id).toBe(selected.cart.restaurant_id);
    expect((await web.get('/api/cart')).body.total).toBe(277);
    const replacement = await send('first one');
    expect(replacement.status).toBe('PREVIEW');
    expect(replacement.cart.total).toBeLessThan(selected.cart.total);
    expect(replacement.cart.items[0].dish_id).toBe(declined.dishes[0].id);
    expect(replacement.cart.items[0].dish_id).not.toBe(
      selected.cart.items[0].dish_id,
    );
    expect(model).not.toHaveBeenCalled();
    await web
      .delete('/api/cart/items/' + replacement.cart.items[0].dish_id)
      .expect(200);
  });
});
