import { expect, test } from '@playwright/test';
import { control, field, shown, tap } from './helpers';

// The field worker's day, in the app's web build against the smoke test's API:
// create an account, join a project with its code, fill in surveys (one
// offline), fix what the checks flag, keep a draft, and send everything.

const joinCode = process.env.E2E_JOIN_CODE ?? '';
const apiUrl = process.env.E2E_API_URL ?? '';
const joinerName = process.env.E2E_JOINER_NAME ?? 'Phone Tester';
const projectName = process.env.E2E_PROJECT_NAME ?? '';

test('create an account, fill in surveys offline and online, send them', async ({ page }) => {
  test.skip(!joinCode || !apiUrl || !projectName, 'Set E2E_JOIN_CODE, E2E_PROJECT_NAME and E2E_API_URL (pnpm smoke does).');
  const email = `phone-${Date.now()}@example.com`;

  // --- Create an account --------------------------------------------------
  await page.goto('/');
  await tap(page, 'Create an account', 'link');
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
  await expect(shown(page, 'server')).toHaveText(`Server: ${apiUrl.replace('http://', '')}`);
  await field(page, 'Your name').fill(joinerName);
  await field(page, 'Email').fill(email);
  await field(page, 'Choose a password').fill('a-good-password-1');
  await tap(page, 'Create account');
  await expect(page.getByRole('heading', { name: `Hello, ${joinerName}` })).toBeVisible();
  await expect(page.getByTestId('sync-headline')).toHaveText('All sent');
  // A new account is in no project yet.
  await expect(page.getByTestId('no-projects')).toBeVisible();

  // --- Join the project with its code ---------------------------------------
  await tap(page, 'Join a project', 'link');
  await field(page, 'Join code').fill('ZZZZ-ZZZZ');
  await tap(page, 'Join');
  await expect(page.getByTestId('join-error-title')).toHaveText('No project has this code');
  // Typed in lower case, as people do: still accepted.
  await field(page, 'Join code').fill(joinCode.toLowerCase());
  await tap(page, 'Join');
  await expect(page.getByTestId('join-done')).toContainText(`You joined ${projectName}`);
  await expect(page.getByTestId('join-done')).toContainText('as field worker');
  await tap(page, 'Done');
  await expect(page.getByTestId('project-heading')).toHaveText([projectName]);

  // --- A survey, with mistakes the checks catch -----------------------------
  await tap(page, `Surveys in ${projectName}`, 'link');
  const form = shown(page, 'form-card').filter({ hasText: 'Smoke household survey' });
  await form.click();
  await tap(page, 'Start survey');
  await expect(page.getByTestId('question')).toHaveCount(3);
  await field(page, 'Household size').fill('four');
  await tap(page, 'Finish survey');
  await expect(page.getByTestId('finish-problems')).toContainText('2 answers need attention');
  await expect(page.getByTestId('question-problem')).toHaveText([
    '"Household size" must be a number',
    '"Main water source" is required',
  ]);

  // Fixed: the problems go as the answers change.
  await field(page, 'Household size').fill('5');
  await tap(page, 'Well', 'radio');
  await expect(page.getByTestId('question-problem')).toHaveCount(0);
  await field(page, 'Notes').fill('Far from the tap');
  await tap(page, 'Finish survey');

  // Back at the list. Home says it was saved, and it is sent by itself.
  await expect(form).toBeVisible();
  await tap(page, 'Back');
  await expect(page.getByTestId('sync-card')).toContainText('Saved: Smoke household survey');
  await expect(page.getByTestId('sync-headline')).toHaveText('All sent');
  await tap(page, 'Sync', 'tab');
  await expect(page.getByTestId('sent-count')).toHaveText('Surveys sent in the last 30 days: 1');
  await tap(page, 'Home', 'tab');

  // --- Offline: the next one waits safely on the phone ---------------------
  await page.context().setOffline(true);
  await tap(page, `Surveys in ${projectName}`, 'link');
  await form.click();
  await tap(page, 'Start survey');
  await field(page, 'Household size').fill('2');
  await tap(page, 'Piped water', 'radio');
  await tap(page, 'Finish survey');

  // --- A draft: left half-done, it is still there to continue --------------
  await form.click();
  await tap(page, 'Start survey');
  await field(page, 'Household size').fill('3');
  await tap(page, 'Back');
  await tap(page, 'Back');
  await expect(page.getByTestId('sync-headline')).toHaveText('1 waiting');
  await expect(page.getByTestId('sync-card')).toContainText('No connection. Your work is safe on this phone.');
  await expect(page.getByTestId('sync-card')).toContainText('1 not finished');
  await page.getByTestId('sync-card').click();
  await expect(page.getByTestId('waiting-kind')).toHaveText([/1 survey$/]);
  const draft = page.getByTestId('draft-interview');
  await expect(draft).toHaveCount(1);
  await expect(draft).toContainText('1 answer');

  // Signing out now warns: work on this phone isn't sent yet.
  await tap(page, 'Menu');
  await tap(page, 'Sign out');
  await expect(page.getByTestId('confirm-sign-out')).toContainText('2 items are not sent yet');
  await tap(page, 'Stay signed in');

  // Continue the draft: the answer was saved. Then delete it.
  await draft.click();
  await expect(field(page, 'Household size')).toHaveValue('3');
  await tap(page, 'Delete survey');
  await tap(page, 'Yes, delete it');
  await expect(page.getByTestId('draft-interview')).toHaveCount(0);

  // --- Back online: send what waited ---------------------------------------
  await page.context().setOffline(false);
  await tap(page, 'Send now');
  await expect(page.getByTestId('send-status')).toHaveText('All sent');
  await expect(page.getByTestId('sent-count')).toHaveText('Surveys sent in the last 30 days: 2');

  // Nothing unsent: signing out needs no warning.
  await tap(page, 'Menu');
  await tap(page, 'Sign out');
  await expect(page.getByTestId('confirm-sign-out')).toContainText('Everything is sent.');
  await tap(page, 'Yes, sign out');
  await expect(control(page, 'Sign in')).toBeVisible();
});
