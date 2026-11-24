import { expect, test } from '@playwright/test';

// The app's sign-in, in its web build, against the smoke test's API.

const email = process.env.E2E_ENUM_EMAIL ?? '';
const password = process.env.E2E_ENUM_PASSWORD ?? '';
const apiUrl = process.env.E2E_API_URL ?? '';

test('sign in, explain failures, sign out', async ({ page }) => {
  test.skip(!email || !password || !apiUrl, 'Set E2E_ENUM_EMAIL, E2E_ENUM_PASSWORD and E2E_API_URL (pnpm smoke does).');

  await page.goto('/');
  // Not signed in: the app opens on the sign-in screen, with the server from the build.
  await expect(page.getByRole('heading', { name: 'FieldNotes' })).toBeVisible();
  await expect(page.getByLabel('Server address')).toHaveValue(apiUrl);

  // A server that isn't there: the "offline" explanation.
  await page.getByLabel('Server address').fill('127.0.0.1:9');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('sign-in-error-title')).toHaveText("Can't reach the server");
  await expect(page.getByTestId('sign-in-error')).toContainText('Nothing answered at http://127.0.0.1:9.');

  // The right server, the wrong password.
  await page.getByLabel('Server address').fill(apiUrl);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('sign-in-error-title')).toHaveText('Wrong email or password');
  await expect(page.getByTestId('sign-in-error')).toContainText(`The server at ${apiUrl} answered`);

  // Signed in.
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /^Hello, / })).toBeVisible();
  await expect(page.getByTestId('signed-in-as')).toHaveText(`Signed in as ${email}`);

  // The forms are downloaded on sign-in (the smoke test published this one).
  const smokeForm = page.getByTestId('form-card').filter({ hasText: 'Smoke household survey' });
  await expect(smokeForm).toBeVisible();
  await expect(smokeForm).toContainText('Version 1 · 3 questions');
  // Under its project, with the role in it.
  await expect(page.getByTestId('project-section').filter({ has: smokeForm }).getByTestId('project-heading')).toHaveText(
    /^Smoke project A · Field worker$/,
  );
  await smokeForm.click();
  await expect(page.getByRole('heading', { name: 'Smoke household survey' })).toBeVisible();
  await expect(page.getByTestId('question-preview')).toHaveText([
    /1\. Household size.*Number · required/,
    /2\. Main water source.*One choice · required/,
    /3\. Notes.*Short text/,
  ]);
  await page.getByRole('link', { name: 'Back to forms' }).click();
  // Back to the same forms screen, not a second one stacked on top.
  await expect(page.getByTestId('forms-status')).toHaveCount(1);

  // Offline: the forms stay, and the app says why it can't update them.
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Update forms' }).click();
  await expect(page.getByTestId('forms-status')).toContainText("Offline: can't reach the server.");
  await expect(smokeForm).toBeVisible();
  await page.context().setOffline(false);
  await page.getByRole('button', { name: 'Update forms' }).click();
  await expect(page.getByTestId('forms-status')).toHaveText(/^Up to date/);

  // Signed out: back to the sign-in screen.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});
