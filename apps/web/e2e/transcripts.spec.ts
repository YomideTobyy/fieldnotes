import { expect, test } from '@playwright/test';
import { admin, signIn } from './helpers';

// Phase 7: an interview's transcript, beside the interview, in a real browser.
// The smoke test made the participant and its recorded interview
// (E2E_TRANSCRIPT_PAGE is that participant's page).

const participantPage = process.env.E2E_TRANSCRIPT_PAGE ?? '';
const transcriptFile = process.env.E2E_TRANSCRIPT_FILE_NAME ?? '';

test('a transcript beside the interview: upload a subtitle file, correct it, save, download', async ({ page }) => {
  test.skip(!admin.email || !participantPage || !transcriptFile, 'Set E2E_ADMIN_*, E2E_TRANSCRIPT_PAGE and E2E_TRANSCRIPT_FILE_NAME (pnpm smoke does).');
  await signIn(page);
  await page.goto(participantPage);
  await page.waitForLoadState('networkidle');

  const editor = page.getByTestId('transcript').first();
  const box = editor.getByLabel('Transcript', { exact: true });
  await expect(editor).toContainText('No transcript yet');

  // A subtitle file from a transcription tool: numbers and timings are dropped.
  const srt = '1\n00:00:01,000 --> 00:00:03,500\nI came by road.\n\n2\n00:00:04,000 --> 00:00:06,000\nIt took three days.\n';
  await editor.locator('input[type=file]').setInputFiles({ name: 'take-1.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt) });
  await expect(box).toHaveValue('I came by road.\nIt took three days.');
  await expect(editor.getByText('Not saved yet')).toBeVisible();

  // Corrected by hand, then saved.
  await box.fill('Participant: I came by road, with my cousin.\nParticipant: It took three days.');
  await editor.getByRole('button', { name: 'Save transcript' }).click();
  await expect(editor.getByTestId('transcript-notice')).toHaveText('Saved.');

  // Still there after a reload, and downloadable under the interview's name.
  await page.reload();
  await expect(page.getByTestId('transcript').first().getByLabel('Transcript', { exact: true })).toHaveValue(
    'Participant: I came by road, with my cousin.\nParticipant: It took three days.',
  );
  const download = page.waitForEvent('download');
  await page.getByTestId('download-transcript').first().click();
  expect((await download).suggestedFilename()).toBe(transcriptFile);
});
