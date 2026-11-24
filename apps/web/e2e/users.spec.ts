import { expect, test, type Browser } from '@playwright/test';
import { admin, fillLogin, signIn } from './helpers';

// User management in a real browser, checked from the other side too: what
// the login page says to the user in question (a second, separate browser).

/** Tries to sign in as someone else, in a fresh browser; returns the login page's message. */
async function loginMessage(browser: Browser, email: string, password: string) {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL });
  const page = await context.newPage();
  await fillLogin(page, email, password);
  // (Not getByRole('alert'): Next.js adds its own hidden route announcer with that role.)
  const message = (await page.locator('p.notice').textContent())?.trim();
  await context.close();
  return message;
}

test('create, change, deactivate and reactivate a user', async ({ page, browser }) => {
  test.skip(!admin.email || !admin.password, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (pnpm smoke does).');
  const stamp = Date.now();
  const email = `browser-enum-${stamp}@example.com`;
  await signIn(page);

  // A new enumerator, with a generated first password.
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Users' }).click();
  await expect(page.getByTestId('user-row').filter({ hasText: '(you)' })).toHaveCount(1);
  await page.getByRole('link', { name: 'New user' }).click();
  await page.getByLabel('Name').fill(`Browser Enumerator ${stamp}`);
  await page.getByLabel('Email (used to sign in)').fill(email);
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByLabel('First password')).toHaveValue(/^[^-]{4}(-[^-]{4}){3}$/);
  const firstPassword = await page.getByLabel('First password').inputValue();
  await page.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByRole('status')).toHaveText('User created. Give them their email address and first password.');

  // The account works (and, being an enumerator, is kept out of the dashboard).
  expect(await loginMessage(browser, email, firstPassword)).toBe('This dashboard is for admins. Enumerators use the mobile app.');

  // Rename, and set a new password: the old one stops working.
  await page.getByLabel('Name').fill(`Renamed Enumerator ${stamp}`);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Generate' }).click();
  // Wait for the generated password to be in the box before reading it (read
  // too early, it was once still empty on a slow machine).
  await expect(page.getByLabel('New password')).toHaveValue(/^[^-]{4}(-[^-]{4}){3}$/);
  const newPassword = await page.getByLabel('New password').inputValue();
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText(/^Password changed\./)).toBeVisible();
  expect(await loginMessage(browser, email, firstPassword)).toBe('Wrong email or password.');

  // Deactivate: even the right password is refused (with the same message, revealing nothing).
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Deactivate' }).click();
  await expect(page.locator('dl.facts').getByText('Deactivated')).toBeVisible();
  expect(await loginMessage(browser, email, newPassword)).toBe('Wrong email or password.');

  // Reactivate: the account works again.
  await page.getByRole('button', { name: 'Reactivate' }).click();
  await expect(page.locator('dl.facts').getByText('Active')).toBeVisible();
  expect(await loginMessage(browser, email, newPassword)).toBe('This dashboard is for admins. Enumerators use the mobile app.');
  await page.goto('/users');
  await expect(page.getByTestId('user-row').filter({ hasText: `Renamed Enumerator ${stamp}` })).toContainText('Active');

  // Your own page offers nothing that would lock you out.
  await page.getByTestId('user-row').filter({ hasText: '(you)' }).getByRole('link').click();
  await expect(page.getByText("You can't deactivate your own account. Another admin can.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0);
  await expect(page.getByLabel('Role')).toHaveCount(0);
});

test('sign-up from the app: turn on, replace the code, turn off', async ({ page }) => {
  test.skip(!admin.email || !admin.password, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (pnpm smoke does).');
  await signIn(page);
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Users' }).click();
  const section = page.getByRole('region', { name: 'Sign-up from the app' });

  // Whatever state it is in, start from "off".
  if (await section.getByRole('button', { name: 'Turn off sign-up' }).isVisible()) {
    page.once('dialog', (dialog) => dialog.accept());
    await section.getByRole('button', { name: 'Turn off sign-up' }).click();
  }
  await expect(section.getByTestId('join-code-off')).toBeVisible();

  await section.getByRole('button', { name: 'Turn on sign-up' }).click();
  const code = section.getByTestId('join-code');
  await expect(code).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const first = await code.textContent();

  // A new code replaces the old one (after a confirmation).
  page.once('dialog', (dialog) => dialog.accept());
  await section.getByRole('button', { name: 'New code' }).click();
  await expect(code).not.toHaveText(first ?? '');
  await expect(code).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  page.once('dialog', (dialog) => dialog.accept());
  await section.getByRole('button', { name: 'Turn off sign-up' }).click();
  await expect(section.getByTestId('join-code-off')).toBeVisible();
});
