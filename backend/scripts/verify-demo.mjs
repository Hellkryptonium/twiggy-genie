import assert from 'node:assert/strict';
import { user } from '@twiggy/database';
import { inArray } from 'drizzle-orm';

export async function verifyDemo(browser, origin, db) {
  const contexts = [];
  const ids = [];
  const errors = [];
  async function visit(mobile) {
    const context = await browser.newContext({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1366, height: 768 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    contexts.push(context);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', (error) => errors.push(error.name));
    const button = (name) => page.getByRole('button', { name, exact: true });
    const press = (locator) => (mobile ? locator.tap() : locator.click());
    const get = (path) => context.request.get(origin + '/api/' + path);
    const history = async () => (await get('genie/history')).json();
    const fits = async () => {
      await page.evaluate(() => document.fonts.ready);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    };
    const enter = async () => {
      const demo = button('Try demo');
      await demo.waitFor();
      await fits();
      const box = await demo.boundingBox();
      assert(
        box && box.y >= 0 && box.y + box.height <= page.viewportSize().height,
      );
      await press(demo);
      await page.getByLabel('Your food request').waitFor();
      const { user } = await (await get('auth/get-session')).json();
      ids.push(user.id);
      await page.getByText('₹600 per order').waitFor();
      await page.getByText('Avoiding Peanuts').waitFor();
      const state = await history();
      assert.equal(state.turns.length, 0);
      assert.equal(state.cart.total, 0);
      assert.equal(state.pending, null);
      await fits();
      return (await (await get('profile')).json()).id;
    };
    const send = async (message) => {
      await page.getByLabel('Your food request').fill(message);
      await press(button('Send'));
    };
    const checkRecent = async (orderId) => {
      const panel = page.getByRole('region', { name: 'Recent orders' });
      await press(button('Recent orders'));
      if (orderId) {
        await panel.getByText('#' + orderId.slice(0, 8)).waitFor();
        assert.equal(await panel.getByRole('listitem').count(), 1);
      } else {
        await panel.getByText(/will appear here after checkout/).waitFor();
        assert.equal(await panel.getByRole('listitem').count(), 0);
      }
      const { orders } = await (await get('orders')).json();
      assert.deepEqual(
        orders.map((order) => order.order_id),
        orderId ? [orderId] : [],
      );
      await fits();
      await press(button('Recent orders'));
    };
    await page.goto(origin);
    const profile = await enter();
    return {
      page,
      profile,
      enter,
      button,
      press,
      get,
      history,
      send,
      fits,
      checkRecent,
    };
  }

  try {
    const desktop = await visit(false);
    await desktop.send('Find idli under 600');
    await desktop.page
      .getByRole('list', { name: 'Dish suggestions' })
      .waitFor();
    await desktop.send('Second one');
    await desktop.button('Place order · ₹286').waitFor();
    // "Under 600" caps this request at ₹599, one rupee below the demo budget.
    await desktop.page.getByText('Chat limit ₹599').waitFor();
    await desktop.page
      .getByText('₹313 left')
      .filter({ visible: true })
      .waitFor();
    await desktop.send('Make it two');
    const approve = desktop.button('Place order · ₹572');
    await approve.waitFor();
    await desktop.page
      .getByText('₹27 left')
      .filter({ visible: true })
      .waitFor();

    // Start a second session while the first still has a live approval.
    const mobile = await visit(true);
    assert.notEqual(desktop.profile, mobile.profile);
    await mobile.send('Find a dosa');
    const cards = mobile.page.getByRole('list', { name: 'Dish suggestions' });
    await mobile.press(cards.getByRole('button', { name: /^Add / }).first());
    const phoneApproval = mobile.page.getByRole('button', {
      name: /^Place order ·/,
    });
    await phoneApproval.waitFor();
    const phone = await mobile.history();
    assert.match(phone.cart.items[0].name, /dosa/i);
    assert.equal((await desktop.history()).cart.total, 572);
    await desktop.press(approve);
    await desktop.page.getByText('Live', { exact: true }).waitFor();
    const placed = (await desktop.history()).turns.at(-1);
    assert.equal(placed.status, 'PLACED');
    await desktop.checkRecent(placed.order_id);
    await mobile.checkRecent();
    assert.equal((await mobile.get('orders/' + placed.order_id)).status(), 404);
    const unchanged = await mobile.history();
    assert.equal(unchanged.cart.total, phone.cart.total);
    assert(unchanged.pending.reply_id === phone.pending.reply_id);
    assert.equal(unchanged.turns.length, phone.turns.length);

    // Let checkout finish on the server, then drop just the response.
    let approvals = 0;
    const chat = origin + '/api/genie/chat';
    await mobile.page.route(chat, async (route) => {
      approvals++;
      const response = await route.fetch();
      assert.match(await response.text(), /"status":"PLACED"/);
      await route.abort('failed');
    });
    await mobile.send('yes');
    await mobile.page
      .getByText(/Check Recent orders before ordering again/)
      .waitFor();
    await mobile.page.getByText('Live', { exact: true }).waitFor();
    const other = (await mobile.history()).turns.at(-1);
    assert.equal(other.status, 'PLACED');
    await mobile.checkRecent(other.order_id);
    assert.equal(approvals, 1);
    await mobile.page.unroute(chat);
    assert.equal((await desktop.get('orders/' + other.order_id)).status(), 404);
    for (const visitor of [desktop, mobile]) {
      await visitor.page.reload();
      await visitor.page.getByText('Live', { exact: true }).waitFor();
      await visitor.checkRecent(
        visitor === desktop ? placed.order_id : other.order_id,
      );
      const foreignMessage =
        visitor === desktop ? 'Find a dosa' : 'Find idli under 600';
      assert.equal(
        await visitor.page.getByText(foreignMessage, { exact: true }).count(),
        0,
      );
      await visitor.fits();
    }
    await mobile.press(mobile.button('Sign out'));
    await mobile.button('Try demo').waitFor();
    assert.equal((await mobile.get('profile')).status(), 401);
    await mobile.page.setViewportSize({ width: 360, height: 740 });
    assert.notEqual(await mobile.enter(), mobile.profile);
    await mobile.checkRecent();
    assert.equal(new Set(ids).size, 3);
    await mobile.send('Find idli within 600');
    await cards.waitFor();
    await mobile.send('Second one');
    await mobile.button('Place order · ₹286').waitFor();
    await mobile.page
      .getByText('₹314 left')
      .filter({ visible: true })
      .waitFor();
    await mobile.send('Make it two');
    await mobile.button('Place order · ₹572').waitFor();
    await mobile.page.getByText('₹28 left').filter({ visible: true }).waitFor();
    assert.equal(
      (await desktop.get('orders/' + placed.order_id)).status(),
      200,
    );
    assert.deepEqual(errors, []);
    console.log(
      'Desktop and touch-emulated mobile demos passed. Separate carts, approvals, recent orders and fresh start after sign-out.',
    );
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await db.delete(user).where(inArray(user.id, ids));
  }
}
