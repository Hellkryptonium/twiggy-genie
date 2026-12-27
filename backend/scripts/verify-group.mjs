import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { user } from '@twiggy/database';
import { inArray } from 'drizzle-orm';

// Two independent cookie jars. The only state transferred between them is the invite link.
export async function verifyGroup(browser, origin, db) {
  const desktop = await browser.newContext({
    viewport: { width: 1366, height: 768 },
  });
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const emails = [];
  const errors = [];
  async function signup(context, link, name, friend) {
    const page = await context.newPage();
    const email = randomUUID() + '@example.com';
    emails.push(email);
    page.setDefaultTimeout(14000);
    page.on('pageerror', (error) => errors.push(error.name));
    const field = (label) => page.getByLabel(label, { exact: true });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const press = (locator) => (friend ? locator.tap() : locator.click());
    const text = (value) => page.getByText(value, { exact: true }).waitFor();
    await page.goto(link);
    await button('Sign in').waitFor();
    assert.equal(new URL(page.url()).hash, '');
    await press(page.getByRole('link', { name: 'Sign up' }));
    await field('Name').fill(name);
    await field('Email address').fill(email);
    await field('Password').fill(randomUUID());
    await press(button('Create account'));
    await page.waitForURL(origin + '/onboarding');
    await page.reload();
    await field('City').selectOption('Bengaluru');
    await field('Delivery address').fill(name + ' test street');
    await press(page.getByText('Vegetarian', { exact: true }));
    if (friend) await press(field('Peanuts'));
    await field('Default budget per order').fill(friend ? '600' : '3000');
    await press(button('Save and continue'));
    return { page, field, button, text, click: (name) => press(button(name)) };
  }
  try {
    const owner = await signup(desktop, origin, 'Asha', false);
    await owner.click('Start group order');
    await owner.page
      .getByRole('combobox', { name: 'Restaurant' })
      .selectOption('R001');
    await owner.field('Group budget (₹)').fill('1500');
    await owner.click('Create invite link');
    const invite = await owner.field('Group invite link').inputValue();
    assert(
      new URL(invite).origin === origin &&
        /^#join=[\w-]{43}$/.test(new URL(invite).hash),
    );
    await owner.click('Add Mysore Masala Dosa · ₹343');
    await owner.text('₹343 of ₹1,500');
    const friend = await signup(mobile, invite, 'Priya', true);
    await friend.click('Join group order');
    await friend.text('₹343 of ₹1,500');
    await friend.page.reload();
    await friend.text('Only the organiser can approve this order.');
    assert.equal(await friend.button('Review group order').count(), 0);
    assert.equal(
      await friend.button('Add Lemon Rice (Regular) · ₹228').count(),
      0,
    );
    assert.equal(
      await owner.button('Add Lemon Rice (Regular) · ₹228').count(),
      1,
    );
    await friend.click('Add Idli Sambar · ₹286');
    await friend.text('₹629 of ₹1,500');
    await owner.text('₹629 of ₹1,500');
    await owner.click('Review group order');
    await owner.button('Place order · ₹629').waitFor();
    assert.equal(
      await friend.page
        .getByRole('group', { name: 'Checkout approval' })
        .count(),
      0,
    );
    await friend.click('Increase Idli Sambar');
    await owner.text('₹915 of ₹1,500');
    await owner.text('Review the latest group order before approving.');
    assert.equal(await owner.button('Place order · ₹629').count(), 0);
    await owner.click('Review group order');
    await owner.click('Decline');
    await owner.text('No order placed. The group cart is unchanged.');
    await owner.click('Review group order');
    await owner.button('Place order · ₹915').waitFor();
    assert.equal(await owner.field('Group invite link').count(), 0);
    for (const { page } of [owner, friend]) {
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        'Horizontal overflow',
      );
    }
    const approval = owner.field('Or type yes and press Enter');
    const bounds = await approval.boundingBox();
    assert(
      bounds && bounds.y >= 0 && bounds.y + bounds.height <= 768,
      'Approval input is below the desktop viewport',
    );
    await approval.fill('haan');
    await approval.press('Enter');
    await owner.button('Place order · ₹915').waitFor();
    // The owner loses connectivity with a valid preview still on screen.
    let replies = 0;
    owner.page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        request.url().includes('/api/shared-orders/') &&
        request.postDataJSON().action === 'reply'
      )
        replies++;
    });
    await desktop.setOffline(true);
    await owner.page.waitForFunction(() => !navigator.onLine);
    await owner.click('Place order · ₹915');
    await owner.button('Place order · ₹915').waitFor({ state: 'detached' });
    await owner.page
      .getByRole('alert')
      .filter({ hasText: /offline/i })
      .waitFor();
    assert.equal(replies, 0);
    await desktop.setOffline(false);
    await owner.page.waitForFunction(() => navigator.onLine);
    await owner.text('₹915 of ₹1,500');
    await owner.button('Review group order').waitFor();
    assert.equal(await owner.button('Place order · ₹915').count(), 0);
    assert.equal(
      replies,
      0,
      'An offline approval was submitted after reconnecting',
    );
    await owner.click('Review group order');
    await owner.button('Place order · ₹915').waitFor();
    // Let the server commit the fresh approval, then lose just its response.
    let lostReply = false;
    await owner.page.route('**/api/shared-orders/*', async (route) => {
      const request = route.request();
      if (
        request.method() !== 'POST' ||
        request.postDataJSON().action !== 'reply'
      )
        return route.continue();
      const response = await route.fetch();
      lostReply = (await response.json()).status === 'PLACED';
      await route.abort('failed');
    });
    await approval.fill('yes');
    await approval.press('Enter');
    await owner.text('Group order placed');
    assert.equal(lostReply, true);
    assert.equal(replies, 1);
    await friend.text('Group order placed');
    await owner.page.getByText(/Simulated delivery/).waitFor();
    assert.equal(await friend.page.getByText(/Simulated delivery/).count(), 0);
    assert.equal(await friend.button('Cancel group order').count(), 0);
    await owner.click('Cancel group order');
    await owner.text('Group order cancelled');
    await friend.page.reload();
    await friend.text('Group order cancelled');
    for (const shopper of [owner, friend]) {
      await shopper.click('Back to Genie');
      await shopper.click('Recent orders');
      const panel = shopper.page.getByRole('region', { name: 'Recent orders' });
      if (shopper === owner) {
        await panel.getByText(/Group order ·/).waitFor();
        await panel.getByText(/Order cancelled/).waitFor();
        await panel.getByText('₹915', { exact: true }).waitFor();
        assert.equal(await panel.getByRole('listitem').count(), 1);
      } else {
        await panel.getByText(/will appear here after checkout/).waitFor();
        assert.equal(await panel.getByRole('listitem').count(), 0);
      }
    }
    for (const context of [desktop, mobile]) {
      const history = await (
        await context.request.get(origin + '/api/genie/history')
      ).json();
      assert.equal(history.cart.total, 0);
      assert.equal(history.pending, null);
      assert.equal(history.turns.length, 0);
    }
    assert.deepEqual(errors, []);
    console.log(
      'Desktop owner and touch-emulated mobile friend passed. ₹343 → ₹629 → ₹915. Zero offline approvals sent. One fresh approval, recovered after losing the placement response. Only the owner saw the cancelled receipt.',
    );
  } finally {
    await Promise.all([desktop.close(), mobile.close()]);
    await db.delete(user).where(inArray(user.email, emails));
  }
}
