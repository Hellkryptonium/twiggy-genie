import assert from 'node:assert/strict';
import { orders, session, user } from '@twiggy/database';
import { eq, inArray, sql } from 'drizzle-orm';

// Only the local verification app uses these faults. Each run owns its demo accounts.
export async function verifyRecovery(browser, origin, db, carts, mobile) {
  const viewport = mobile
    ? { width: 390, height: 844 }
    : { width: 1366, height: 768 };
  const page = await browser.newPage({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(12000);
  const context = page.context();
  const ids = [];
  const errors = [];
  const chat = origin + '/api/genie/chat';
  const clear = carts.clear;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const press = (control) => (mobile ? control.tap() : control.click());
  const click = (name) => press(button(name));
  const approval = page.getByRole('group', { name: 'Checkout approval' });
  const recent = page.getByRole('region', { name: 'Recent orders' });
  const empty = recent.getByText(/will appear here after checkout/);
  const input = page.getByLabel('Your food request');
  const get = async (path) => {
    const response = await page.request.get(origin + '/api/' + path);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const history = () => get('genie/history');
  const enter = async () => {
    await click('Try demo');
    await input.waitFor();
    ids.push((await get('auth/get-session')).user.id);
    return (await get('profile')).id;
  };
  const review = async () => {
    if (mobile) await press(page.getByRole('button', { name: /Your cart ·/ }));
    await click('Review order');
    await approval.waitFor();
  };
  let posts = 0;
  page.on('pageerror', (error) => errors.push(error.name));
  page.on('request', (req) => {
    if (req.url() === chat && req.method() === 'POST') posts++;
  });
  async function loseReply(control, expected, message) {
    const before = posts;
    let status;
    await page.route(
      chat,
      async (route) => {
        const response = await route.fetch();
        status = JSON.parse(
          (await response.text()).trim().split('\n').at(-1),
        ).status;
        await route.abort('failed');
      },
      { times: 1 },
    );
    await press(control);
    await page.getByRole('alert').filter({ hasText: message }).waitFor();
    assert.equal(status, expected);
    assert.equal(posts, before + 1);
    assert.equal(await approval.count(), 0);
  }
  try {
    await page.goto(origin);
    const profile = await enter();
    const orderCount = () => db.$count(orders, eq(orders.profileId, profile));
    await click('Find a dosa');
    await click('Send');
    const add = page.getByRole('button', { name: /^Add / }).first();
    await loseReply(add, 'PREVIEW', /Connection interrupted/);
    const afterAdd = await history();
    assert.equal(afterAdd.cart.items.length, 1);
    assert.equal(afterAdd.cart.items[0].quantity, 1);
    assert.equal(afterAdd.turns.length, 2);
    await review();
    const place = button('Place order · ₹' + afterAdd.cart.total);
    await place.waitFor();
    console.log(
      viewport.width,
      'Lost Add reply recovered one portion and a fresh review',
    );

    const before = posts;
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await press(place);
    await page
      .getByRole('alert')
      .filter({ hasText: /Nothing was sent/ })
      .waitFor();
    assert.equal(await approval.count(), 0);
    assert.equal(await page.getByRole('alert').count(), 1);
    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    await page.getByText(/Past preview/).waitFor();
    assert.equal(posts, before);
    assert.equal(await approval.count(), 0);
    await review();
    assert.equal(
      posts,
      before + 1,
      'Only the fresh review should have been sent',
    );
    assert.equal(await orderCount(), 0);
    console.log(
      viewport.width,
      'Offline approval dropped, no order on reconnect',
    );

    // Fail inside the real transaction, after the insert and both deletes.
    let failed = false;
    carts.clear = async function (tx, id) {
      await clear.call(this, tx, id);
      if (id === profile) {
        failed = true;
        await tx.execute(sql`select 1 / 0`);
      }
    };
    await press(place);
    await page
      .getByText(/Please preview your cart again before confirming/)
      .waitFor();
    carts.clear = clear;
    assert(failed);
    assert.equal(await orderCount(), 0);
    const rolledBack = await history();
    assert.deepEqual(rolledBack.cart, afterAdd.cart);
    assert.equal(rolledBack.pending, null);
    assert.doesNotMatch(
      await page.locator('body').innerText(),
      /division by zero|select 1|Drizzle/i,
    );
    console.log(viewport.width, 'Rollback left the cart intact and no receipt');

    // Read through a separate connection before allowing the placement to commit.
    await review();
    let sawEmpty = false;
    carts.clear = async function (tx, id) {
      await clear.call(this, tx, id);
      if (id !== profile) return;
      await click('Recent orders');
      await empty.waitFor();
      sawEmpty = true;
    };
    await press(place);
    await page.getByText('Live', { exact: true }).waitFor();
    carts.clear = clear;
    assert(sawEmpty);
    const placed = (await history()).turns.at(-1);
    assert.equal(placed.status, 'PLACED');
    const receipt = recent.getByText('#' + placed.order_id.slice(0, 8));
    await receipt.waitFor();
    const read = page.waitForResponse(origin + '/api/orders');
    await click('Refresh');
    const refreshed = await (await read).json();
    assert.equal(refreshed.orders.length, 1);
    assert.equal(refreshed.orders[0].order_id, placed.order_id);
    await receipt.waitFor();
    assert.equal(await orderCount(), 1);
    assert.equal((await history()).cart.total, 0);
    console.log(
      viewport.width,
      'Empty during placement, one receipt after commit and refresh',
    );

    const saved = await page.request.put(origin + '/api/profile', {
      data: {
        city: 'Pune',
        diet: 'veg',
        budget: 3000,
        allergens: [],
        address: 'Test street',
      },
    });
    assert.equal(saved.status(), 200);
    const added = await page.request.post(origin + '/api/cart/items', {
      data: { dish_id: 'D0558', quantity: 21 },
    });
    assert.equal(added.status(), 200);
    await page.reload();
    await review();
    const first = button('Continue · ₹2,100');
    const second = button('Confirm again · ₹2,100');
    await loseReply(
      first,
      'SECOND_CONFIRMATION_REQUIRED',
      /first approval alone.*Review order/,
    );
    const waiting = await history();
    assert.equal(waiting.pending.status, 'SECOND_CONFIRMATION_REQUIRED');
    assert.equal(waiting.cart.total, 2100);
    assert.equal(await orderCount(), 1);
    await review();
    await press(first);
    await second.waitFor();
    assert.notEqual(
      (await history()).pending.reply_id,
      waiting.pending.reply_id,
    );
    assert.equal(await orderCount(), 1);
    await loseReply(second, 'PLACED', /Check Recent orders/);
    await click('Recent orders');
    await recent.getByText('₹2,100', { exact: true }).waitFor();
    assert.equal(await orderCount(), 2);
    console.log(
      viewport.width,
      'Lost ₹2,100 first and final replies, two fresh approvals placed one order',
    );

    const next = await page.request.post(origin + '/api/cart/items', {
      data: { dish_id: 'D0558' },
    });
    assert.equal(next.status(), 200);
    await page.reload();
    await review();
    await click('Recent orders');
    await receipt.waitFor();
    await db
      .update(session)
      .set({ expiresAt: new Date(0) })
      .where(eq(session.userId, ids[0]));
    const denied = page.waitForResponse(chat);
    await click('Place order · ₹100');
    assert.equal((await denied).status(), 401);
    await button('Try demo').waitFor();
    assert.equal(await approval.count(), 0);
    assert.equal(await recent.count(), 0);
    assert.equal(await orderCount(), 2);
    assert.notEqual(await enter(), profile);
    await click('Recent orders');
    await empty.waitFor();
    const fresh = await history();
    assert.equal(fresh.turns.length, 0);
    assert.equal(fresh.cart.total, 0);
    assert.equal(fresh.pending, null);
    assert.equal(await approval.count(), 0);
    assert.deepEqual(errors, []);
    console.log(viewport.width, 'Expired approval rejected, fresh demo clean');
  } finally {
    carts.clear = clear;
    await page.close();
    await db.delete(user).where(inArray(user.id, ids));
  }
}
