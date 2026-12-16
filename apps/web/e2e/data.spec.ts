import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { admin, openProjectForms, projectName, signIn } from './helpers';

// A form's data in a real browser, using the form and submission the smoke
// test created (E2E_DATA_FORM_TITLE): read a submission, export and download
// the CSV, and preview what an AI analysis would send. It never starts an
// analysis: that would be a real, paid AI request.

const formTitle = process.env.E2E_DATA_FORM_TITLE ?? '';
const submissionId = process.env.E2E_DATA_SUBMISSION_ID ?? '';

test('submissions, a CSV export, and the AI preview', async ({ page }) => {
  test.skip(!admin.email || !formTitle || !projectName, 'Set E2E_ADMIN_*, E2E_PROJECT_NAME and E2E_DATA_FORM_TITLE (pnpm smoke does).');
  await signIn(page);

  // The form and its submissions.
  await openProjectForms(page);
  await page.getByRole('link', { name: formTitle }).click();
  const tabs = page.getByRole('navigation', { name: 'Form sections' });
  await tabs.getByRole('link', { name: 'Submissions' }).click();
  await expect(page.getByRole('heading', { name: `Submissions: ${formTitle}` })).toBeVisible();
  if (submissionId) {
    await page.locator(`a[href$="/submissions/${submissionId}"]`).click();
  } else {
    await page.getByRole('link', { name: 'View' }).first().click();
  }

  // Answers next to their questions, choices as their labels.
  const answers = page.locator('dl.answers');
  await expect(answers.locator('div', { hasText: 'Main water source' }).locator('dd')).toHaveText('Well');
  await expect(answers.locator('div', { hasText: 'Household size' }).locator('dd')).toHaveText('4');

  // A new export: its status updates by itself, then the file downloads.
  await page.getByRole('link', { name: /^← Submissions/ }).click();
  await page.getByRole('navigation', { name: 'Form sections' }).getByRole('link', { name: 'Exports' }).click();
  const rowsBefore = await page.getByTestId('export-row').count();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByTestId('export-row')).toHaveCount(rowsBefore + 1);
  const newest = page.getByTestId('export-row').first();
  await expect(newest.getByText('Ready')).toBeVisible({ timeout: 30_000 });

  const [download] = await Promise.all([page.waitForEvent('download'), newest.getByRole('link', { name: 'Download' }).click()]);
  expect(download.suggestedFilename()).toBe('smoke-household-survey-submissions.csv');
  const bytes = await readFile((await download.path())!);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // the byte order mark Excel needs
  const csv = bytes.toString('utf8');
  expect(csv).toContain('"Main water source"');
  expect(csv).toContain('"Well"');

  // The AI preview: the phone number is replaced before anything would be sent.
  await page.getByRole('navigation', { name: 'Form sections' }).getByRole('link', { name: 'AI themes' }).click();
  await page.getByRole('listitem').filter({ hasText: 'Notes' }).getByRole('link', { name: 'Preview and analyse' }).click();
  await expect(page.getByRole('heading', { name: 'Preview: Notes' })).toBeVisible();
  await expect(page.getByTestId('redacted').first()).toHaveText('The tap is far, call [PHONE]');
  await expect(page.getByText('Removed in these answers: 1 phone number.')).toBeVisible();
  // AI themes are off on a new server (settings.spec.ts turns them on and off).
  await expect(page.getByRole('button', { name: 'Run the analysis' })).toBeDisabled();
  await expect(page.getByTestId('ai-blocked')).toContainText('turned off on this server');
});
