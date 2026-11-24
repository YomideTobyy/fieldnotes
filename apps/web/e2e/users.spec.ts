import { expect, test, type Browser } from '@playwright/test';
import { admin, fillLogin, openProjectForms, projectName, signIn } from './helpers';

// Accounts (the platform owner's pages) and projects in a real browser. Sign-ins
// are checked from the other side too, in a second, separate browser.

/** Tries to sign in as someone else, in a fresh browser: 'signed in', or the login page's message. */
async function loginMessage(browser: Browser, email: string, password: string) {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL });
  const page = await context.newPage();
  await fillLogin(page, email, password);
  // (Not getByRole('alert'): Next.js adds its own hidden route announcer with that role.)
  const welcome = page.getByRole('heading', { name: /^Welcome, / });
  const notice = page.locator('p.notice');
  await expect(welcome.or(notice)).toBeVisible();
  const message = (await welcome.isVisible()) ? 'signed in' : (await notice.textContent())?.trim();
  await context.close();
  return message;
}

test('create, change, deactivate and reactivate an account', async ({ page, browser }) => {
  test.skip(!admin.email || !admin.password, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (pnpm smoke does).');
  const stamp = Date.now();
  const email = `browser-enum-${stamp}@example.com`;
  await signIn(page);

  // A new account, with a generated first password.
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Accounts' }).click();
  await expect(page.getByTestId('user-row').filter({ hasText: '(you)' })).toHaveCount(1);
  await page.getByRole('link', { name: 'New account' }).click();
  await page.getByLabel('Name').fill(`Browser Enumerator ${stamp}`);
  await page.getByLabel('Email (used to sign in)').fill(email);
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByLabel('First password')).toHaveValue(/^[^-]{4}(-[^-]{4}){3}$/);
  const firstPassword = await page.getByLabel('First password').inputValue();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toHaveText('User created. Give them their email address and first password.');

  // The account works (it signs in; it sees no project until it joins one).
  expect(await loginMessage(browser, email, firstPassword)).toBe('signed in');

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
  expect(await loginMessage(browser, email, newPassword)).toBe('signed in');
  await page.goto('/users');
  await expect(page.getByTestId('user-row').filter({ hasText: `Renamed Enumerator ${stamp}` })).toContainText('Active');

  // Your own page offers nothing that would lock you out.
  await page.getByTestId('user-row').filter({ hasText: '(you)' }).getByRole('link').click();
  await expect(page.getByText("You can't deactivate your own account. Another platform owner can.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0);
  await expect(page.getByLabel('Role')).toHaveCount(0);
});

test("a project's join code: turn on, replace, turn off (Team page)", async ({ page }) => {
  test.skip(!admin.email || !admin.password || !projectName, 'Set E2E_ADMIN_* and E2E_PROJECT_NAME (pnpm smoke does).');
  await signIn(page);
  await openProjectForms(page);
  await page.getByRole('navigation', { name: 'Project sections' }).getByRole('link', { name: 'Team' }).click();
  const section = page.getByRole('region', { name: 'Join code' });
  // The research lead is listed, as such.
  await expect(page.getByTestId('member-row').filter({ hasText: '(you)' })).toContainText('Research lead');

  // Whatever state it is in, start from "off".
  if (await section.getByRole('button', { name: 'Turn off joining' }).isVisible()) {
    page.once('dialog', (dialog) => dialog.accept());
    await section.getByRole('button', { name: 'Turn off joining' }).click();
  }
  await expect(section.getByTestId('join-code-off')).toBeVisible();

  await section.getByRole('button', { name: 'Turn on joining' }).click();
  const code = section.getByTestId('join-code');
  await expect(code).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const first = await code.textContent();

  // A new code replaces the old one (after a confirmation).
  page.once('dialog', (dialog) => dialog.accept());
  await section.getByRole('button', { name: 'New code' }).click();
  await expect(code).not.toHaveText(first ?? '');
  await expect(code).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  page.once('dialog', (dialog) => dialog.accept());
  await section.getByRole('button', { name: 'Turn off joining' }).click();
  await expect(section.getByTestId('join-code-off')).toBeVisible();
});

test('create a project, and switch between projects', async ({ page }) => {
  test.skip(!admin.email || !admin.password || !projectName, 'Set E2E_ADMIN_* and E2E_PROJECT_NAME (pnpm smoke does).');
  const name = `Browser project ${Date.now()}`;
  await signIn(page);
  await page.getByRole('link', { name: 'Create a project' }).click();
  await page.getByLabel('Project name').fill(name);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByTestId('project-name')).toHaveText(name);
  await expect(page.getByTestId('project-role')).toHaveText('Research lead');

  // The switcher moves to the other project, staying on its forms.
  const switcher = page.getByLabel('Project', { exact: true });
  await switcher.selectOption({ label: `${projectName} (Research lead)` });
  await expect(page.getByTestId('project-name')).toHaveText(projectName);
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}\/forms$/);
  await switcher.selectOption({ label: `${name} (Research lead)` });
  await expect(page.getByTestId('project-name')).toHaveText(name);

  // Both are on the home page, with the role in each.
  await page.goto('/');
  await expect(page.getByTestId('project-row').filter({ hasText: name })).toContainText('Research lead');
  await expect(page.getByTestId('project-row').filter({ hasText: projectName })).toContainText('Research lead');
});
