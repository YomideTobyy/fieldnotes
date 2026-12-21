import { expect, test } from '@playwright/test';
import { admin, signIn } from './helpers';

// Phase 11b: a research lead voids a survey and restores it, with the keyboard
// only, and reads what "Erase permanently" would do (without erasing: the
// smoke test erases through the API). The page ends as it began.

const participantPage = process.env.E2E_TRANSCRIPT_PAGE ?? '';

test('void a survey and restore it with the keyboard; the erase dialog says plainly what it does', async ({ page }) => {
  test.skip(!admin.email || !participantPage, 'Set E2E_ADMIN_* and E2E_TRANSCRIPT_PAGE (pnpm smoke does).');
  await signIn(page);
  await page.goto(participantPage);
  await page.waitForLoadState('networkidle');

  const surveys = page.getByTestId('participant-survey');
  const before = await surveys.count();
  expect(before).toBeGreaterThan(0);
  await expect(page.getByTestId('voided')).toHaveCount(0);

  // The menu, opened and used with the keyboard.
  const more = surveys.first().locator('summary');
  await expect(more).toHaveAttribute('aria-label', /^More actions for /);
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Void…' }).first()).toBeFocused();
  await page.keyboard.press('Enter');

  const voidDialog = page.getByTestId('void-dialog').first();
  await expect(voidDialog).toBeVisible();
  await expect(voidDialog.getByRole('heading', { name: 'Void this survey?' })).toBeVisible();
  // Escape closes it without doing anything.
  await page.keyboard.press('Escape');
  await expect(voidDialog).toBeHidden();
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(voidDialog).toBeVisible();
  const reason = voidDialog.getByLabel('Why? (research leads will see this)');
  await reason.focus();
  await page.keyboard.type('Browser test: <b>sent twice</b>');
  await voidDialog.getByRole('button', { name: 'Void', exact: true }).press('Enter');

  // Gone from the list; under "Voided (1)", with who and why (as text, not HTML).
  await expect(surveys).toHaveCount(before - 1);
  const voided = page.getByTestId('voided');
  await expect(voided).toBeVisible();
  await voided.locator('summary').press('Enter');
  await expect(voided.locator('summary')).toHaveText('Voided (1)');
  const item = voided.getByTestId('voided-item');
  await expect(item).toContainText('Browser test: <b>sent twice</b>');
  await expect(item).toContainText(/Voided by .+:/);
  await expect(item.locator('b')).toHaveCount(0);

  await item.getByRole('button', { name: 'Restore' }).press('Enter');
  await expect(surveys).toHaveCount(before);
  await expect(page.getByTestId('voided')).toHaveCount(0);

  // The erase dialog: what goes, that it can't be undone, backups, exports; code and password. Then Cancel.
  await surveys.first().locator('summary').press('Enter');
  await page.getByRole('button', { name: 'Erase permanently…' }).first().press('Enter');
  const erase = page.getByTestId('erase-dialog').first();
  await expect(erase).toBeVisible();
  await expect(erase).toContainText('This deletes the survey\'s answers from the server.');
  await expect(erase).toContainText('It cannot be undone.');
  await expect(erase).toContainText('backups');
  await expect(erase).toContainText('Export files made before now are not changed.');
  await expect(erase).toContainText(/type the participant's code: FR-001/);
  await expect(erase.getByLabel('Your password')).toHaveAttribute('type', 'password');
  await erase.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(erase).toBeHidden();
  await expect(surveys).toHaveCount(before);
});
