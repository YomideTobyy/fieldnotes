import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FAKE_SERVER, fakeServer } from './fake-server';
import { field, tap, useServer } from './helpers';

// Every screen of the app at phone size, in light, dark and with extra large
// text. A picture of each goes to test-results/screens (or SCREENS_DIR), to
// look through after a change:
//   pnpm --filter @fieldnotes/mobile screens
// What can be checked without eyes is checked here: nothing wider than the
// phone, nothing to tap smaller than 48, no two things to tap on top of each other.

const folder = process.env.SCREENS_DIR || join(__dirname, '..', 'test-results', 'screens');

for (const look of ['light', 'dark', 'extra-large'] as const) {
  test(`every screen, ${look}`, async ({ page }) => {
    test.setTimeout(240_000);
    page.setDefaultTimeout(15_000);
    await page.emulateMedia({ colorScheme: look === 'dark' ? 'dark' : 'light' });
    const server = await fakeServer(page);
    // A pretend phone with little battery and storage left, when asked for.
    await page.addInitScript(() => {
      const phone = window as unknown as { low?: boolean };
      navigator.getBattery = async () => ({ level: phone.low ? 0.09 : 0.8, charging: false });
      navigator.storage.estimate = async () => ({ quota: phone.low ? 100_000_000 : 50_000_000_000, usage: 0 });
    });
    mkdirSync(join(folder, look), { recursive: true });
    let n = 0;
    const shot = async (name: string) => {
      await page.waitForTimeout(250);
      n += 1;
      await page.screenshot({ path: join(folder, look, `${String(n).padStart(2, '0')}-${name}.png`) });
      expect(await problems(page), name).toEqual([]);
    };
    const back = () => tap(page, 'Back');

    // --- Not signed in -------------------------------------------------------
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await useServer(page, FAKE_SERVER);
    await shot('sign-in');
    await field(page, 'Email').fill('amina@example.org');
    await field(page, 'Password').fill('wrong');
    await tap(page, 'Sign in');
    await expect(page.getByTestId('sign-in-error')).toBeVisible();
    await shot('sign-in-error');
    await tap(page, 'Create an account', 'link');
    await shot('sign-up');
    await back();
    await tap(page, 'Forgot password?', 'link');
    await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
    await shot('forgot-password');
    await back();

    // --- A new account: no project yet ----------------------------------------
    server.projects = 'none';
    await field(page, 'Password').fill('a-good-password-1');
    await tap(page, 'Sign in');
    await expect(page.getByTestId('no-projects')).toBeVisible();
    if (look === 'extra-large') {
      await tap(page, 'Account', 'tab');
      await tap(page, 'Preferences', 'link');
      await tap(page, 'Extra large', 'radio');
      await expect(page.getByTestId('preferences-outcome')).toBeVisible();
      await back();
      await tap(page, 'Home', 'tab');
    }
    await shot('home-no-project');
    await tap(page, 'Participants', 'tab');
    await shot('participants-no-project');
    await tap(page, 'Home', 'tab');
    await tap(page, 'Menu');
    await shot('menu');
    await tap(page, 'Join a project');
    await field(page, 'Join code').fill('K7MP-Q2XR');
    await shot('join');
    await tap(page, 'Join');
    await expect(page.getByTestId('join-done')).toBeVisible();
    await shot('join-done');
    await tap(page, 'Done');

    // --- Home, and the main tabs ------------------------------------------------
    await expect(page.getByTestId('project-card')).toHaveCount(2);
    await shot('home');
    await tap(page, 'Menu');
    await tap(page, 'Update forms');
    await expect(page.getByTestId('forms-result')).toContainText('Up to date');
    await shot('menu-update-forms');
    await tap(page, 'OK');
    await tap(page, 'Menu');
    await tap(page, 'About FieldNotes');
    await shot('menu-about');
    await tap(page, 'OK');
    await tap(page, 'Menu');
    await tap(page, 'Sign out');
    await shot('menu-sign-out');
    await tap(page, 'Stay signed in');
    await tap(page, 'Sync', 'tab');
    await shot('sync-all-sent');
    await tap(page, 'Account', 'tab');
    await expect(page.getByRole('link', { name: 'Email address' })).toBeVisible();
    await shot('account');
    for (const [row, name] of [['Preferences', 'account-preferences'], ['Name', 'account-name'], ['Email address', 'account-email'], ['Password', 'account-password'], ['Other devices', 'account-devices'], ['Your projects', 'account-projects']] as const) {
      await tap(page, row, 'link');
      await page.waitForTimeout(200);
      await shot(name);
      if (name === 'account-projects') {
        await tap(page, 'Leave Livelihoods study');
        await shot('account-leave');
        await tap(page, 'Stay');
      }
      await back();
    }

    // --- A survey without a participant -------------------------------------------
    await tap(page, 'Home', 'tab');
    await tap(page, 'Surveys in Water points in the northern districts', 'link');
    await shot('surveys');
    await tap(page, 'Water point check', 'link');
    await shot('survey-start');
    await tap(page, 'Start survey');
    await expect(page.getByRole('button', { name: 'Finish survey' })).toBeAttached();
    await shot('survey');
    await tap(page, 'Finish survey');
    await expect(page.getByTestId('finish-problems')).toBeVisible();
    await shot('survey-problems');
    await tap(page, 'Delete survey');
    await shot('survey-delete');
    await tap(page, 'Keep it');
    await field(page, 'How many people live in this household?').fill('4');
    await tap(page, 'Well or borehole', 'radio');
    server.offline = true;
    await tap(page, 'Finish survey');
    await page.waitForTimeout(400);
    await back().catch(() => undefined);

    // --- Participants ------------------------------------------------------------
    await tap(page, 'Home', 'tab');
    await expect(page.getByTestId('sync-headline')).toHaveText('1 waiting');
    await shot('home-waiting-offline');
    await tap(page, 'Participants in Livelihoods study', 'link');
    await shot('participants');
    await tap(page, 'Water points in the northern districts', 'radio');
    await shot('participants-no-prefix');
    await tap(page, 'How it works');
    await shot('participants-how-it-works');
    await tap(page, 'OK');
    await tap(page, 'Livelihoods study', 'radio');
    await tap(page, 'Add participant', 'link');
    await shot('new-participant');
    await tap(page, 'Save participant');
    await expect(page.getByTestId('participant-problem')).toBeVisible();
    await shot('new-participant-problem');
    await tap(page, 'The participant has given informed consent', 'checkbox');
    await tap(page, 'They agreed to be audio-recorded', 'checkbox');
    await tap(page, 'Save participant');
    await expect(page.getByTestId('participant-code')).toHaveText('AM-003');
    await shot('participant');

    // --- A recorded interview ---------------------------------------------------------
    await tap(page, 'Start interview: Life history guide');
    await expect(page.getByTestId('recording-bar')).toBeVisible();
    await shot('interview-ready');
    await tap(page, 'Start recording');
    await expect(page.getByTestId('recording-state')).toHaveText('Recording');
    await page.waitForTimeout(1500);
    await tap(page, 'Done: How did you come to live here?', 'checkbox');
    await field(page, 'Notes: How did you come to live here?').fill('Came by bus in 1998, with an aunt');
    await tap(page, 'Add a follow-up question to: How did you come to live here?');
    await shot('interview-add-follow-up');
    await field(page, 'Follow-up question').fill('Who helped you when you arrived?');
    await tap(page, 'Add');
    await page.waitForTimeout(1200);
    await shot('interview-recording');
    await tap(page, 'Back');
    await shot('interview-still-recording');
    await tap(page, 'Keep recording');
    await tap(page, 'Pause recording');
    await shot('interview-paused');
    await tap(page, 'Stop recording');
    await expect(page.getByTestId('recording-state')).toHaveText('Recorded');
    await shot('interview-recorded');
    await tap(page, 'Finish interview');
    await shot('interview-finish');
    await tap(page, 'Not yet');
    await tap(page, 'Discard interview');
    await shot('interview-discard');
    await tap(page, 'Keep it');
    await back();
    await expect(page.getByTestId('recorded-card')).toHaveCount(1);
    await shot('participant-with-interview');
    await back();
    await tap(page, 'Sync', 'tab');
    await expect(page.getByTestId('open-interview')).toHaveCount(1);
    await shot('sync-waiting');

    // --- Finished, then refused by the server -----------------------------------------
    await page.getByTestId('open-interview').click();
    await tap(page, 'Finish interview');
    await tap(page, 'Yes, finish');
    server.refuse = true;
    server.offline = false;
    await expect(page.getByTestId('send-status')).toBeVisible();
    await tap(page, 'Send now').catch(() => undefined);
    await expect(page.getByTestId('rejected-interview')).toBeVisible();
    await shot('sync-needs-fixing');
    await page.getByTestId('rejected-interview').click();
    await shot('survey-refused');
    await back();
    await tap(page, 'Participants', 'tab');
    await page.getByTestId('participant-card').filter({ hasText: 'AM-003' }).click();
    await shot('participant-refused');
    await page.getByTestId('recorded-card').click();
    await shot('interview-refused');
    await back();
    await back();
    await page.getByTestId('participant-card').filter({ hasText: 'AM-002' }).click();
    await tap(page, 'Start interview: Life history guide');
    await expect(page.getByTestId('notes-only')).toBeVisible();
    await shot('interview-notes-only');
    await back();
    await back();

    // --- Little battery and storage left ------------------------------------------------
    await page.evaluate(() => void ((window as unknown as { low?: boolean }).low = true));
    await page.getByTestId('participant-card').filter({ hasText: 'AM-001' }).click();
    await tap(page, 'Start interview: Life history guide');
    await expect(page.getByTestId('battery-warning')).toBeVisible();
    await expect(page.getByTestId('storage-warning')).toBeVisible();
    await shot('interview-low-battery-and-storage');
  });
}

/** What is wrong with the screen as it is now, in words. */
function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth) found.push(`wider than the phone: ${document.documentElement.scrollWidth}`);
    const dialog = [...document.querySelectorAll('[role="dialog"]')].at(-1);
    const all = [...(dialog ?? document).querySelectorAll<HTMLElement>('button, a, input, textarea, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="tab"]')];
    const shown = all
      .map((element) => ({ element, box: element.getBoundingClientRect(), name: element.getAttribute('aria-label') ?? element.textContent ?? '' }))
      .filter(({ element, box }) => {
        if (box.width === 0 || box.bottom <= 0 || box.top >= window.innerHeight) return false;
        // Really in front (not on a hidden screen underneath).
        const x = Math.min(window.innerWidth - 1, Math.max(0, box.left + box.width / 2));
        const y = Math.min(window.innerHeight - 1, Math.max(0, box.top + box.height / 2));
        const front = document.elementFromPoint(x, y);
        return front !== null && (element === front || element.contains(front));
      });
    for (const { element, box, name } of shown) {
      if (box.height < 47.5 || box.width < 47.5) found.push(`too small to tap (${Math.round(box.width)}x${Math.round(box.height)}): ${name}`);
      // (The projects at the top of Participants scroll sideways.)
      if (element.closest('[role="radiogroup"]')) continue;
      if (box.left < -0.5 || box.right > window.innerWidth + 0.5) found.push(`sticks out of the screen: ${name}`);
    }
    shown.forEach((a, i) =>
      shown.slice(i + 1).forEach((b) => {
        if (a.element.contains(b.element) || b.element.contains(a.element)) return;
        const width = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const height = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (width > 1 && height > 1) found.push(`on top of each other: ${a.name} / ${b.name}`);
      }),
    );
    return found;
  });
}

declare global {
  interface Navigator {
    getBattery(): Promise<{ level: number; charging: boolean }>;
  }
}
