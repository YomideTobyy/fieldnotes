import { expect, test } from '@playwright/test';
import { control, field, shown, tap, useServer } from './helpers';

// The app's sign-in, in its web build, against the smoke test's API.

const email = process.env.E2E_ENUM_EMAIL ?? '';
const password = process.env.E2E_ENUM_PASSWORD ?? '';
const apiUrl = process.env.E2E_API_URL ?? '';

test('sign in, explain failures, sign out', async ({ page }) => {
  test.skip(!email || !password || !apiUrl, 'Set E2E_ENUM_EMAIL, E2E_ENUM_PASSWORD and E2E_API_URL (pnpm smoke does).');

  await page.goto('/');
  // Not signed in: the app opens on the sign-in screen, with the server from the build.
  await expect(page.getByRole('heading', { name: 'FieldNotes' })).toBeVisible();
  await expect(page.getByTestId('server')).toHaveText(`Server: ${apiUrl.replace('http://', '')}`);

  // A server that isn't there: the "offline" explanation.
  await useServer(page, '127.0.0.1:9');
  await field(page, 'Email').fill(email);
  await field(page, 'Password').fill(password);
  await tap(page, 'Sign in');
  await expect(page.getByTestId('sign-in-error-title')).toHaveText("Can't reach the server");
  await expect(page.getByTestId('sign-in-error')).toContainText('Nothing answered at http://127.0.0.1:9.');

  // The right server, the wrong password.
  await useServer(page, apiUrl);
  await field(page, 'Password').fill('not-the-password');
  await tap(page, 'Sign in');
  await expect(page.getByTestId('sign-in-error-title')).toHaveText('Wrong email or password');
  await expect(page.getByTestId('sign-in-error')).toContainText(`The server at ${apiUrl} answered`);

  // Signed in: the projects with the role in each, and nothing about accounts or servers.
  await field(page, 'Password').fill(password);
  await tap(page, 'Sign in');
  await expect(page.getByRole('heading', { name: /^Hello, / })).toBeVisible();
  await expect(page.getByTestId('sync-headline')).toHaveText('All sent');
  const project = page.getByTestId('project-card').filter({ hasText: 'Smoke project A' });
  await expect(project).toContainText('Field worker');

  // The forms are downloaded on sign-in (the smoke test published this one).
  await tap(page, 'Surveys in Smoke project A', 'link');
  const smokeForm = shown(page, 'form-card').filter({ hasText: 'Smoke household survey' });
  await expect(smokeForm).toContainText('3 questions');
  await smokeForm.click();
  await expect(page.getByRole('heading', { name: 'Smoke household survey' })).toBeVisible();
  await expect(page.getByTestId('form-version')).toContainText('Version 1.');
  await expect(page.getByTestId('question-preview')).toHaveText([
    /1\. Household size.*Number · required/,
    /2\. Main water source.*One choice · required/,
    /3\. Notes.*Short text/,
  ]);
  await tap(page, 'Back');
  await expect(smokeForm).toHaveCount(1);
  await tap(page, 'Back');

  // Offline: the app says why it can't update the forms, and keeps them.
  await page.context().setOffline(true);
  await tap(page, 'Menu');
  await tap(page, 'Update forms');
  await expect(page.getByTestId('forms-result')).toContainText('No connection. Downloaded');
  await tap(page, 'OK');
  await tap(page, 'Surveys in Smoke project A', 'link');
  await expect(smokeForm).toBeVisible();
  await tap(page, 'Back');
  await page.context().setOffline(false);
  await tap(page, 'Sync', 'tab');
  await tap(page, 'Update forms');
  await expect(page.getByTestId('forms-status')).toHaveText(/^Up to date/);

  // Who, which server and which version: on the Account tab.
  await tap(page, 'Account', 'tab');
  await expect(page.getByTestId('signed-in-as')).toHaveText(email);
  await expect(page.getByTestId('server-address')).toContainText(apiUrl);
  await expect(page.getByTestId('app-version')).toContainText(/\d+\.\d+\.\d+/);

  // Signed out: back to the sign-in screen.
  await tap(page, 'Sign out');
  await tap(page, 'Yes, sign out');
  await expect(control(page, 'Sign in')).toBeVisible();
});
