import { expect, test } from '@playwright/test';
import { admin, fillLogin } from './helpers';

// Undoing and locking an email change in a real browser. Email is off in the
// smoke test, so it can't make a change itself: it puts two accounts that just
// changed their address in its own throwaway database (see scripts/smoke.ps1).

const token = process.env.E2E_UNDO_TOKEN ?? '';

test('in the first 24 hours the Account page says from when the change can be locked, without the button', async ({ page }) => {
  test.skip(!token || !admin.password, 'Set E2E_UNDO_TOKEN (pnpm smoke does).');
  await fillLogin(page, 'undo.new@example.com', admin.password);
  await expect(page.getByRole('heading', { name: /^Welcome, / })).toBeVisible();
  await page.goto('/account');
  await page.waitForLoadState('networkidle');
  const lock = page.getByTestId('email-lock');
  await expect(lock).toContainText('can undo this change until');
  await expect(lock).toContainText('You can lock this change from');
  await expect(lock.getByRole('button')).toHaveCount(0);
});

test('the link sent to the previous address undoes the change, once, and nobody gets in before a new password', async ({ page }) => {
  test.skip(!token || !admin.password, 'Set E2E_UNDO_TOKEN (pnpm smoke does).');
  await page.goto(`/undo-email-change#token=${token}`);
  await expect(page.getByText('undo.old@example.com').first()).toBeVisible();
  // Taken out of the address bar, and it stays out after the refresh of a first
  // visit (the device's time zone), which once brought it back.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.location.href)).not.toContain(token);
  await expect(page.getByText(/Only do this if you did not change/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo the change' }).click();
  const done = page.getByTestId('email-undone');
  await expect(done).toContainText('undo.old@example.com');
  // Email is off here, so it says what to do instead.
  await expect(done.getByRole('link', { name: 'Forgot password?' })).toBeVisible();

  for (const email of ['undo.old@example.com', 'undo.new@example.com']) {
    await fillLogin(page, email, admin.password);
    await expect(page.locator('p.notice')).toContainText('Wrong email or password');
  }

  for (const used of [token, 'A'.repeat(43)]) {
    await page.goto('/login'); // only the part after "#" differs: leave the page first
    await page.goto(`/undo-email-change#token=${used}`);
    await expect(page.getByTestId('undo-link-invalid')).toBeVisible();
    await expect(page.locator('main')).not.toContainText('@example.com');
  }
});

test('"Lock this change now" on the Account page, 24 hours after the change, closes it, and the history shows it', async ({ page }) => {
  test.skip(!token || !admin.password, 'Set E2E_UNDO_TOKEN (pnpm smoke does).');
  await fillLogin(page, 'lock.new@example.com', admin.password);
  await expect(page.getByRole('heading', { name: /^Welcome, / })).toBeVisible();
  await page.goto('/account');
  await page.waitForLoadState('networkidle');
  const lock = page.getByTestId('email-lock');
  await expect(lock).toContainText('can undo this change until');
  await lock.getByRole('button', { name: 'Lock this change now' }).click();
  await expect(lock).toHaveCount(0);
  await expect(page.getByTestId('email-history').locator('tbody tr').first()).toContainText('Change locked');
});
