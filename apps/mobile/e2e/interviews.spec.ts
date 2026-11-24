import { expect, test, type Page } from '@playwright/test';

// The enumerator's day, in the app's web build against the smoke test's API:
// create an account with the join code, fill in interviews (one offline),
// fix what the checks flag, keep a draft, and send everything.

const joinCode = process.env.E2E_JOIN_CODE ?? '';
const apiUrl = process.env.E2E_API_URL ?? '';
const joinerName = process.env.E2E_JOINER_NAME ?? 'Phone Tester';
const projectName = process.env.E2E_PROJECT_NAME ?? '';

/**
 * A text box by its label, on the screen being shown. (On the web, the screen
 * underneath, e.g. sign-in under sign-up, stays in the page, hidden, and label
 * lookups, unlike role lookups, would find its boxes too.)
 */
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true }).filter({ visible: true });

test('create an account, fill in interviews offline and online, send them', async ({ page }) => {
  test.skip(!joinCode || !apiUrl || !projectName, 'Set E2E_JOIN_CODE, E2E_PROJECT_NAME and E2E_API_URL (pnpm smoke does).');
  const email = `phone-${Date.now()}@example.com`;

  // --- Create an account --------------------------------------------------
  await page.goto('/');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
  await expect(field(page, 'Server address')).toHaveValue(apiUrl);
  await field(page, 'Your name').fill(joinerName);
  await field(page, 'Email').fill(email);
  await field(page, 'Choose a password').fill('a-good-password-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: `Hello, ${joinerName}` })).toBeVisible();
  await expect(page.getByTestId('signed-in-as')).toHaveText(`Signed in as ${email}`);
  await expect(page.getByTestId('send-status')).toHaveText('Nothing waiting to send.');
  // A new account is in no project yet.
  await expect(page.getByTestId('no-projects')).toBeVisible();

  // --- Join the project with its code ---------------------------------------
  await page.getByRole('link', { name: 'Join a project' }).click();
  await field(page, 'Join code').fill('ZZZZ-ZZZZ');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByTestId('join-error-title')).toHaveText('No project has this code');
  // Typed in lower case, as people do: still accepted.
  await field(page, 'Join code').fill(joinCode.toLowerCase());
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByTestId('join-done')).toContainText(`You joined ${projectName} (as field worker)`);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('project-heading')).toHaveText([`${projectName} · Field worker`]);

  const form = page.getByTestId('form-card').filter({ hasText: 'Smoke household survey' });

  // --- An interview, with mistakes the checks catch -------------------------
  await form.click();
  await page.getByRole('button', { name: 'Start interview' }).click();
  await expect(page.getByTestId('question')).toHaveCount(3);
  await field(page, 'Household size').fill('four');
  await page.getByRole('button', { name: 'Finish interview' }).click();
  await expect(page.getByTestId('finish-problems')).toContainText('2 answers need attention');
  await expect(page.getByTestId('question-problem')).toHaveText([
    '"Household size" must be a number',
    '"Main water source" is required',
  ]);

  // Fixed: the problems go as the answers change.
  await field(page, 'Household size').fill('5');
  await page.getByRole('radio', { name: 'Well' }).click();
  await expect(page.getByTestId('question-problem')).toHaveCount(0);
  await field(page, 'Notes').fill('Far from the tap');
  await page.getByRole('button', { name: 'Finish interview' }).click();

  // Back home: finished, and sent by itself.
  await expect(page.getByTestId('finished-note')).toContainText('Interview finished: Smoke household survey.');
  await expect(page.getByTestId('send-status')).toHaveText(/^All sent: 1 interview just now\.$|^Nothing waiting to send\.$/);
  await expect(page.getByTestId('sent-count')).toHaveText('Sent from this phone (last 30 days): 1');

  // --- Offline: the next one waits safely on the phone ---------------------
  await page.context().setOffline(true);
  await form.click();
  await page.getByRole('button', { name: 'Start interview' }).click();
  await field(page, 'Household size').fill('2');
  await page.getByRole('radio', { name: 'Piped water' }).click();
  await page.getByRole('button', { name: 'Finish interview' }).click();
  await expect(page.getByTestId('send-status')).toContainText('1 finished interview waiting to send. Offline:');

  // --- A draft: left half-done, it is still there to continue --------------
  await form.click();
  await page.getByRole('button', { name: 'Start interview' }).click();
  await field(page, 'Household size').fill('3');
  await page.getByRole('link', { name: 'Back to home' }).click();
  const draft = page.getByTestId('draft-interview');
  await expect(draft).toHaveCount(1);
  await expect(draft).toContainText('1 answer');

  // Signing out now warns: work on this phone isn't sent yet.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByTestId('confirm-sign-out')).toContainText('2 interviews are not sent yet');
  await page.getByRole('button', { name: 'Stay signed in' }).click();

  // Continue the draft: the answer was saved. Then delete it.
  await draft.click();
  await expect(field(page, 'Household size')).toHaveValue('3');
  await page.getByRole('button', { name: 'Delete interview' }).click();
  await page.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page.getByTestId('draft-interview')).toHaveCount(0);

  // --- Back online: send what waited ---------------------------------------
  await page.context().setOffline(false);
  await page.getByRole('button', { name: 'Send now' }).click();
  await expect(page.getByTestId('send-status')).toHaveText('All sent: 1 interview just now.');
  await expect(page.getByTestId('sent-count')).toHaveText('Sent from this phone (last 30 days): 2');

  // Nothing unsent: signing out needs no warning.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});
