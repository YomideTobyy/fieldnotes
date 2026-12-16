import { expect, test, type Page } from '@playwright/test';
import { admin, signIn } from './helpers';

const onePage = process.env.E2E_RECORDING_PAGE ?? '';
const partsPage = process.env.E2E_PARTS_PAGE ?? '';

const audioOf = (page: Page) => page.getByTestId('interview-audio');
const secondsOf = (page: Page) => audioOf(page).evaluate((audio: HTMLAudioElement) => audio.currentTime);

test('an interview has one player, with the questions beside it: a click goes to that moment', async ({ page }) => {
  test.skip(!admin.email || !onePage, 'Set E2E_ADMIN_* and E2E_RECORDING_PAGE (pnpm smoke does).');
  await signIn(page);
  await page.goto(onePage);
  await page.waitForLoadState('networkidle');

  await expect(page.locator('audio')).toHaveCount(1);
  const questions = page.getByTestId('interview-questions');
  await expect(questions).toContainText('Q1 How did you come here?');
  await expect(questions).toContainText('Follow-up: Who helped you find the work?');
  await expect(questions).toContainText('Mentioned an uncle');
  const download = page.getByTestId('download-audio');
  await expect(download).toHaveCount(1);
  await expect(download).toHaveAttribute('download', /^FR-002_\d{4}-\d{2}-\d{2}_interview-1\.(webm|m4a)$/);

  const second = questions.getByRole('button', { name: /Q2 How do you make a living\?/ });
  await second.click();
  await expect.poll(() => secondsOf(page), { timeout: 5000 }).toBeGreaterThan(0.5);
  await expect(questions.locator('[aria-current="true"]')).toHaveCount(1);
});

/** Three seconds of quiet, in the simplest sound format there is (WAV). */
function quiet(seconds: number): Buffer {
  const samples = Buffer.alloc(8000 * seconds, 128);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + samples.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // plain samples
  head.writeUInt16LE(1, 22); // one channel
  head.writeUInt32LE(8000, 24);
  head.writeUInt32LE(8000, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(samples.length, 40);
  return Buffer.concat([head, samples]);
}

test('an older interview in several files plays as one: the parts follow each other', async ({ page }) => {
  test.skip(!admin.email || !partsPage, 'Set E2E_ADMIN_* and E2E_PARTS_PAGE (pnpm smoke does).');
  // The stored files are made-up bytes: give the browser something it can play.
  const sound = quiet(3);
  await page.route(/\/recordings\/[^/]+\/audio$/, async (route) => {
    const from = Number(/bytes=(\d+)-/.exec(route.request().headers().range ?? '')?.[1] ?? 0);
    await route.fulfill({
      status: 206,
      contentType: 'audio/wav',
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${sound.length - 1}/${sound.length}` },
      body: sound.subarray(from),
    });
  });
  await signIn(page);
  await page.goto(partsPage);
  await page.waitForLoadState('networkidle');

  // Two takes of question 1, one of question 2, and one the phone has not sent yet.
  await expect(page.locator('audio')).toHaveCount(1);
  const parts = page.getByTestId('recording-parts').getByRole('button');
  await expect(parts).toHaveText(['Part 1, from 0:00', 'Part 2, from 0:03', 'Part 3, from 0:06', 'Part 4, from 0:09']);
  await expect(parts.nth(3)).toBeDisabled();
  await expect(page.getByTestId('download-audio')).toHaveAttribute('download', /_interview-1_recordings\.zip$/);

  // Question 2 is in the third file.
  const questions = page.getByTestId('interview-questions');
  await questions.getByRole('button', { name: /Q2/ }).click();
  await expect(parts.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('interview-position')).toContainText(/^0:0[78] of 0:12/);
  // What was not sent yet can't be played.
  await expect(questions.getByRole('button', { name: /Follow-up/ })).toHaveCount(0);

  // The second part starts by itself when the first ends.
  await parts.nth(0).click();
  await expect(parts.nth(1)).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
  await expect(page.getByTestId('interview-position')).toContainText(/^0:0[45] of 0:12/);
  expect(await audioOf(page).evaluate((audio: HTMLAudioElement) => audio.paused)).toBe(false);
});
