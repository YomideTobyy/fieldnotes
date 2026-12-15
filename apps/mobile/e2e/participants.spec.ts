import { expect, test, type Page } from '@playwright/test';

// Phase 6 in the app's web build: a field worker with a participant prefix
// adds a participant (consent first), fills in a survey for them, records an
// interview with one continuous recording across guide questions and a
// follow-up (Edge's fake microphone), and everything is sent.

const email = process.env.E2E_RECORDER_EMAIL ?? '';
const password = process.env.E2E_RECORDER_PASSWORD ?? '';
const apiUrl = process.env.E2E_API_URL ?? '';
const projectName = process.env.E2E_PROJECT_NAME ?? '';

/** A text box on the screen being shown (hidden screens underneath have boxes with the same labels). */
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true }).filter({ visible: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true });

test('participants: consent first, then a survey and a recorded interview, all sent', async ({ page }) => {
  test.skip(!email || !password || !apiUrl || !projectName, 'Set E2E_RECORDER_EMAIL/PASSWORD, E2E_API_URL and E2E_PROJECT_NAME (pnpm smoke does).');

  await page.goto('/');
  await page.getByLabel('Server address').fill(apiUrl);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Hello, Field Recorder' })).toBeVisible();

  // With a prefix, the project's work starts from its participants.
  const section = page.getByTestId('project-section').filter({ hasText: projectName });
  await expect(section).toContainText('Your codes: FR-001, FR-002...');
  await section.getByTestId('participants-link').click();
  await expect(page.getByRole('heading', { name: 'Participants' })).toBeVisible();
  // FR-001 was added earlier (by the smoke test, through the API): this new
  // "phone" got it back from the server, so its code isn't given out again.
  await expect(page.getByTestId('participant-card')).toHaveText([/FR-001.*sent/]);

  // --- A participant: consent first -----------------------------------------
  await page.getByRole('link', { name: 'Add participant', exact: true }).click();
  await expect(page.getByTestId('new-code')).toHaveText('FR-002');
  await button(page, 'Save participant').click();
  await expect(page.getByTestId('participant-problem')).toContainText('Tick the consent box first');
  await page.getByRole('checkbox', { name: 'The participant has given informed consent' }).click();
  await page.getByRole('checkbox', { name: 'They agreed to be audio-recorded' }).click();
  await field(page, 'How consent was given (optional)').fill('Signed form');
  await button(page, 'Save participant').click();
  await expect(page.getByTestId('participant-code')).toHaveText('FR-002');

  // --- A survey for them -----------------------------------------------------
  await button(page, 'Survey: Smoke household survey').click();
  await field(page, 'Household size').fill('6');
  await page.getByRole('radio', { name: 'Well' }).click();
  await button(page, 'Finish interview').click();
  await expect(page.getByTestId('participant-code')).toHaveText('FR-002');
  await expect(page.getByTestId('survey-card').filter({ visible: true })).toHaveCount(1);

  // --- A recorded interview, with a follow-up --------------------------------
  await button(page, 'Interview: Smoke interview guide').click();
  await expect(page.getByTestId('entry-text')).toHaveText('How did you come here?');
  await expect(page.getByTestId('recording-warning')).toContainText('unfinished audio file may be lost');
  await button(page, 'Start recording').click();
  await expect(button(page, 'Pause recording')).toBeVisible();
  await page.waitForTimeout(1200);
  await button(page, 'Next question').click();
  await expect(page.getByTestId('entry-text')).toHaveText('How do you make a living?');
  await page.waitForTimeout(1200);
  await field(page, 'Notes and observations').fill('Described current work');
  await button(page, 'Add a follow-up question').click();
  await field(page, 'Follow-up question').fill('Who helped you find the work?');
  await button(page, 'Add follow-up').click();
  await expect(page.getByTestId('entry-text')).toHaveText('Who helped you find the work?');
  await field(page, 'Notes and observations').fill('Mentioned an uncle');
  await page.waitForTimeout(1200);
  await button(page, 'Pause recording').click();
  await expect(page.getByTestId('continuous-recorder')).toContainText('Recording paused');
  await button(page, 'Resume recording').click();
  await page.waitForTimeout(500);
  await button(page, 'Stop recording').click();
  await expect(button(page, 'Start recording')).toBeVisible();
  await button(page, 'Previous question').click();
  await button(page, 'Previous question').click();
  await expect(page.getByTestId('take')).toHaveCount(1);
  // Listening back: play, the position and skip buttons appear; pause.
  await button(page, 'Play recording 1').click();
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-position')).toContainText(' / 0:0');
  await button(page, 'Pause recording 1').click();
  await expect(button(page, 'Play recording 1')).toBeVisible();
  await field(page, 'Notes and observations').fill('Calm, smiled');
  // The third guide question is never asked: left out when finishing.
  await button(page, 'Next question').click();
  await expect(page.getByTestId('entry-text')).toHaveText('How do you make a living?');
  await button(page, 'Finish interview').click();
  await button(page, 'Yes, finish').click();
  await expect(page.getByTestId('participant-code')).toHaveText('FR-002');
  await expect(page.getByTestId('recorded-card').filter({ visible: true })).toHaveCount(1);

  // --- Home: everything is sent (participant, survey, interview, audio) ------
  // (No page reload: in a browser the recording lives in memory until sent.)
  await page.getByRole('link', { name: 'Back', exact: true }).filter({ visible: true }).click();
  await page.getByRole('link', { name: 'Back', exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'Hello, Field Recorder' })).toBeVisible();
  const sendNow = button(page, 'Send now');
  // The app may already be sending by itself: then the button goes away, which is fine.
  if (await sendNow.isVisible()) await sendNow.click({ timeout: 5_000 }).catch(() => undefined);
  await expect(page.getByTestId('fieldwork-status')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('send-status')).toHaveText(/^All sent|^Nothing waiting to send\.$/);
});
