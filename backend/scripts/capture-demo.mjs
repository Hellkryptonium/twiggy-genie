import assert from 'node:assert/strict';
import { user } from '@twiggy/database';
import { eq } from 'drizzle-orm';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Use only the disposable local demo. No personal profile or debugging headers.
export async function captureDemo(browser, origin, db) {
  const directory = new URL('../../docs/screenshots/', import.meta.url);
  await mkdir(directory, { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 800 },
    reducedMotion: 'reduce',
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = page.getByLabel('Your food request');
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: fileURLToPath(new URL(name + '.png', directory)),
      animations: 'disabled',
    });
  };
  let id;
  try {
    await page.goto(origin);
    await button('Try demo').click();
    await field.waitFor();
    const session = await page.request.get(origin + '/api/auth/get-session');
    id = (await session.json()).user.id;
    await page.getByText('Your cart is empty').waitFor();
    await page.getByText('Connected', { exact: true }).waitFor();
    await page.evaluate(() =>
      Promise.all([...document.images].map((image) => image.decode())),
    );
    await capture('welcome');
    await page.setViewportSize({ width: 1366, height: 1080 });
    await button('Find a dosa').click();
    await button('Send').click();
    await button('Show more').waitFor();
    await field.blur();
    await capture('suggestions');
    await field.fill('Second one');
    await field.press('Enter');
    await button('Place order · ₹272').waitFor();
    await button('Place order from cart · ₹272').waitFor();
    await field.blur();
    await capture('checkout');
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Place order · ₹272').scrollIntoViewIfNeeded();
    await capture('mobile-review');
    await button('Place order · ₹272').click();
    await page.getByText('Live', { exact: true }).waitFor();
    assert.equal(await button('Place order · ₹272').count(), 0);
    await capture('mobile-tracking');
  } finally {
    await page.close();
    if (id) await db.delete(user).where(eq(user.id, id));
  }
}
