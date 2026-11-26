import { expect, test } from '@playwright/test';
import { admin, signIn } from './helpers';

const participantPage = process.env.E2E_CONTINUOUS_PAGE ?? '';

test('a continuous interview has one player and chapters that seek into it', async ({ page }) => {
  test.skip(!admin.email || !participantPage, 'Set E2E_ADMIN_* and E2E_CONTINUOUS_PAGE (pnpm smoke does).');
  await signIn(page);
  await page.goto(participantPage);
  await page.waitForLoadState('networkidle');

  const interview = page.getByTestId('interview').filter({ has: page.getByTestId('continuous-audio') });
  const audio = interview.getByTestId('continuous-audio');
  const chapters = interview.getByTestId('recording-chapters');
  await expect(audio).toBeVisible();
  await expect(interview.locator('audio')).toHaveCount(1);
  await expect(chapters).toContainText('Q1 How did you come here?');
  await expect(chapters).toContainText('Q2 How do you make a living?');
  await expect(chapters).toContainText('Q2-followup-1 Who helped you find the work?');

  const secondQuestion = chapters.getByRole('button', { name: /^Q2 How do you make a living\?/ });
  await secondQuestion.click();
  await expect.poll(() => audio.evaluate((element: HTMLAudioElement) => element.currentTime), { timeout: 5000 }).toBeGreaterThan(0.5);
});
