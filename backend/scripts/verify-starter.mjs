import assert from 'node:assert/strict';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';

const starters = {
  dosa: ['Find a dosa', 'Find a dosa'],
  spicy: ['Spicy under ₹300', 'Show me something spicy under ₹300.'],
  hinglish: ['Try Hinglish', '₹600 ke andar idli dikhao, peanuts nahi chahiye'],
};

// Substitute only the model. Let MCP supply every dish, price and restriction.
export async function spicyTurn(contents) {
  const result = contents.at(-1).parts[0].functionResponse;
  const part = result
    ? {
        text: result.response.dishes
          .slice(0, 3)
          .map((d) => d.id)
          .join(' '),
      }
    : {
        functionCall: {
          name: 'search_restaurants',
          args: { min_spice: 4, max_price: 299 },
        },
      };
  return { content: { role: 'model', parts: [part] } };
}

// Check before clicking. Playwright can otherwise scroll a clipped control into view.
async function visible(locator) {
  await locator.waitFor();
  const bounds = await locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const log = element.closest('[role=log]')?.getBoundingClientRect();
    return {
      top: box.top,
      bottom: box.bottom,
      fits:
        document.documentElement.scrollWidth <= innerWidth &&
        box.left >= 0 &&
        box.right <= innerWidth &&
        box.top >= (log?.top ?? 0) &&
        box.bottom <= Math.min(log?.bottom ?? innerHeight, innerHeight),
    };
  });
  assert(bounds.fits, locator + ' clipped at ' + JSON.stringify(bounds));
  return Math.round(bounds.bottom);
}

// Each run uses four of the five demo starts allowed per minute on localhost.
export async function verifyStarter(
  browser,
  origin,
  db,
  starter,
  offlineSpicy,
) {
  assert(Object.hasOwn(starters, starter), 'Choose dosa, spicy or hinglish');
  const [label, message] = starters[starter];
  const compare = starter === 'dosa' && process.argv.includes('--compare');
  for (const [width, height] of [
    [1366, 768],
    [1280, 720],
    [390, 844],
    [360, 740],
  ]) {
    const mobile = width < 600;
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
      extraHTTPHeaders: { 'X-Genie-Debug': '1' },
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    let orderReads = 0;
    page.on('request', (request) => {
      if (
        request.url() === origin + '/api/orders' &&
        request.method() === 'GET'
      )
        orderReads++;
    });
    page.on('pageerror', (error) => errors.push(error.name));
    const press = (control) => (mobile ? control.tap() : control.click());
    const button = (name) => page.getByRole('button', { name, exact: true });
    const input = page.getByLabel('Your food request');
    const send = button('Send');
    const more = button('Show more');
    const history = async () =>
      (await page.request.get(origin + '/api/genie/history')).json();
    const submit = async (control) => {
      const response = page.waitForResponse(origin + '/api/genie/chat', {
        timeout: 95000,
      });
      await press(control);
      const stream = await (await response).text();
      return JSON.parse(stream.trim().split('\n').at(-1));
    };
    const balance = (amount) =>
      page
        .getByText('₹' + amount + ' left', { exact: true })
        .filter({ visible: true });
    let id;
    try {
      await page.goto(origin);
      await visible(button('Try demo'));
      await press(button('Try demo'));
      await input.waitFor();
      const session = await page.request.get(origin + '/api/auth/get-session');
      id = (await session.json()).user.id;
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.evaluate(() => scrollY), 0);
      await visible(input);
      assert.equal(await button('Copy draft').count(), 0);
      assert.equal(await button('New chat').count(), 0);
      await visible(balance(600));
      let bottom;
      for (const [name] of Object.values(starters))
        bottom = await visible(button(name));
      await press(button(label));
      assert.equal(await input.inputValue(), message);
      await input.press('End');
      await input.press('Space');
      assert.equal(await input.inputValue(), message + ' ');
      await input.press('Backspace');
      assert.equal(await input.inputValue(), message);
      await visible(send);

      const result = await submit(send);
      assert.equal(
        result.status,
        'MATCHES',
        result.code ?? 'No dish suggestions',
      );
      const calls = result.diagnostics?.calls;
      if (offlineSpicy) assert.equal(calls, 2);
      if (starter !== 'spicy') assert.equal(calls, 0);
      const list = page.getByRole('list', { name: 'Dish suggestions' });
      await visible(button('New chat'));
      await visible(button('Clear chat'));
      const add = list.last().getByRole('button', { name: /^Add / }).first();
      const limit = starter === 'spicy' ? 299 : 600;
      const reason =
        starter === 'spicy'
          ? 'Spicy and within ₹299'
          : result.dishes
                .slice(1)
                .some((d) => d.rating === result.dishes[0].rating)
            ? 'Tied for the highest rating'
            : 'Highest rated among these options';
      await visible(balance(limit));
      await visible(list.getByRole('heading').first());
      await visible(add);
      await visible(
        list.first().getByRole('listitem').first().getByText(reason),
      );
      await visible(input);
      const sendBottom = await visible(send);
      if (compare) {
        await input.fill('Help me choose');
        const comparison = await submit(send);
        assert.equal(comparison.status, 'CLARIFY');
        assert.equal(comparison.diagnostics.calls, 0);
        const reply = page.getByText(/Of those dishes,/);
        await reply.waitFor();
        await visible(more);
        await page.reload();
        await reply.waitFor();
        await visible(more);
        assert.equal(await list.count(), 1);
      }
      // Show more sits below the cards in the scrollable conversation.
      await more.scrollIntoViewIfNeeded();
      await visible(more);
      const next = await submit(more);
      assert.equal(next.status, 'MATCHES');
      assert.equal(next.diagnostics.calls, 0);
      assert(next.dishes.length > 0);
      const seen = new Set();
      for (const dish of [...result.dishes, ...next.dishes]) {
        assert(!seen.has(dish.id));
        seen.add(dish.id);
        assert.equal(dish.veg_type, 'veg');
        assert(!dish.allergens.includes('peanut') && dish.price <= 600);
        if (starter === 'spicy')
          assert(dish.spice_level >= 4 && dish.price < 300);
        else assert.match(dish.name, starter === 'dosa' ? /dosa/i : /idli/i);
      }
      const state = await history();
      assert.equal(state.cart.total, 0);
      assert.equal(state.pending, null);
      assert.deepEqual(state.turns.at(-1).dishes, next.dishes);
      await page.reload();
      await list.nth(1).waitFor();
      assert.equal(await more.count(), next.can_show_more ? 1 : 0);
      await visible(add);
      if (compare) {
        const second = next.dishes[1];
        await input.fill('Second one');
        const preview = await submit(send);
        assert.equal(preview.status, 'PREVIEW');
        assert.equal(preview.diagnostics.calls, 0);
        await visible(button('Place order · ₹' + second.price));
        assert.equal((await history()).cart.items[0].dish_id, second.id);
        assert.deepEqual(errors, []);
        console.log(
          width,
          height,
          'Comparison, reload, Show more, reload and preview',
          second.id,
        );
        continue;
      }
      const selected = next.dishes[0];
      await press(add);
      const place = button('Place order · ₹' + selected.price);
      await visible(place);
      assert.equal((await history()).cart.items[0].dish_id, selected.id);
      await visible(button('Decline'));
      const remaining = limit - selected.price;
      await visible(balance(remaining));
      await press(button('Decline'));
      await page.getByText(/No order placed/).waitFor();
      await page.reload();
      await visible(balance(remaining));
      assert.equal(await place.count(), 0);
      await list
        .first()
        .getByRole('listitem')
        .first()
        .getByText(reason)
        .waitFor({ state: 'attached' });
      if (mobile)
        await press(page.getByRole('button', { name: /Your cart · 1/ }));
      await page
        .getByText(
          (starter === 'spicy' ? 'Chat limit ₹' : 'Budget ₹') + limit,
          { exact: true },
        )
        .waitFor();
      await press(button('Review order'));
      const cartApproval = button('Place order from cart · ₹' + selected.price);
      if (starter === 'spicy') {
        await cartApproval.waitFor();
        const reset = await submit(button('New chat'));
        assert.equal(reset.status, 'RESET');
        assert.equal(reset.diagnostics.calls, 0);
        await page
          .getByText('Started a new request. Your cart is unchanged.')
          .waitFor();
        const saved = await history();
        assert.deepEqual(saved.constraints, {});
        assert.equal(saved.pending, null);
        assert.equal(saved.cart.items[0].dish_id, selected.id);
        assert.equal(saved.turns[0].message, message);
        assert.equal(await place.count(), 0);
        assert.equal(await cartApproval.count(), 0);
        await balance(600 - selected.price).waitFor();
        await press(button('Review order'));
      }
      await press(cartApproval);
      await page.getByText('Live', { exact: true }).waitFor();
      await balance(600).waitFor();
      assert.equal(orderReads, 0);
      const placed = (await history()).turns.at(-1);
      assert.equal(placed.status, 'PLACED');
      const recent = page.getByRole('region', { name: 'Recent orders' });
      const toggle = button('Recent orders');
      const receipt = recent.getByRole('listitem');
      const checkReceipt = async () => {
        await press(toggle);
        await receipt
          .getByText('1 × ' + selected.name, { exact: true })
          .waitFor();
        await receipt
          .getByRole('heading', { name: selected.restaurant_name })
          .waitFor();
        await receipt.getByText('#' + placed.order_id.slice(0, 8)).waitFor();
        await receipt.getByText(/IST/).waitFor();
        assert.equal(await receipt.count(), 1);
        assert.equal(
          await receipt
            .getByText('₹' + selected.price, { exact: true })
            .count(),
          1,
        );
        await receipt.scrollIntoViewIfNeeded();
        await visible(receipt);
      };
      await checkReceipt();
      await press(button('Track order'));
      await recent.getByText('Live', { exact: true }).waitFor();
      await page.reload();
      await input.waitFor();
      await checkReceipt();
      await press(toggle);
      if (starter === 'dosa') {
        // Replay the Phase 4.1 failure on the same temporary account after checkout.
        const saved = await page.request.put(origin + '/api/profile', {
          data: {
            city: 'Delhi',
            diet: 'nonveg',
            budget: 300,
            allergens: ['dairy', 'gluten', 'tree_nut'],
            address: 'Test street',
          },
        });
        assert.equal(saved.status(), 200);
        await page.reload();
        await balance(300).waitFor();
        await input.fill('something non veg');
        const first = await submit(send);
        assert.equal(first.diagnostics.calls, 0);
        await more.waitFor();
        await page.reload();
        const variants = await submit(more);
        assert.equal(variants.diagnostics.calls, 0);
        await visible(page.getByText(/Here are other versions/));
        const options = [...first.dishes, ...variants.dishes];
        assert.equal(new Set(options.map((d) => d.id)).size, 6);
        assert.equal(
          new Set(options.map((d) => d.name.split(' (')[0])).size,
          3,
        );
        const delhi = await history();
        assert.equal(delhi.pending, null);
        assert.equal(delhi.cart.total, 0);
        console.log(
          width,
          height,
          'Delhi variants',
          variants.dishes.map((d) => d.id),
        );
      }
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await press(button('Clear chat'));
      await press(button('Delete messages'));
      await button('Find a dosa').waitFor();
      await page.reload();
      await button('Find a dosa').waitFor();
      assert.equal((await history()).turns.length, 0);
      await checkReceipt();
      assert.deepEqual(errors, []);
      console.log(
        width,
        height,
        label,
        'starter bottom',
        bottom,
        'reply Send bottom',
        sendBottom,
        'after Show more',
        selected.name,
        selected.price,
        'receipt, tracking and reload passed',
        'remaining',
        remaining,
        offlineSpicy ? 'simulated model turns' : 'Gemini calls',
        calls,
      );
    } finally {
      await page.close();
      if (id) await db.delete(user).where(eq(user.id, id));
    }
  }
}
