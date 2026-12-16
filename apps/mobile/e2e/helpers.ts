import type { Page } from '@playwright/test';

// How a test finds things on the screen being shown. (On the web, the screens
// underneath stay in the page, hidden, with boxes and buttons of the same name.)

type Role = 'button' | 'link' | 'tab' | 'checkbox' | 'radio';

/** Something to tap, by the words a screen reader reads out. */
export const control = (page: Page, name: string, role: Role = 'button') =>
  page
    // (The Sync tab also says how much is waiting: "Sync, 2 waiting".)
    .getByRole(role, role === 'tab' ? { name: new RegExp(`^${name}(,|$)`) } : { name, exact: true })
    .filter({ visible: true })
    // (Not on a screen that is behind an open sheet.)
    .and(page.locator(':not([inert] *)'))
    .first();

export const tap = (page: Page, name: string, role: Role = 'button') => control(page, name, role).click();

/** A text box by its label. */
export const field = (page: Page, label: string) => page.getByLabel(label, { exact: true }).filter({ visible: true });

/** Shown on the screen in front. */
export const shown = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

/** Type the server's address: the app built for the tests already knows one. */
export async function useServer(page: Page, url: string) {
  const change = control(page, 'Change the server');
  if (await change.isVisible()) await change.click();
  await field(page, 'Server address').fill(url);
}

export async function signIn(page: Page, url: string, email: string, password: string) {
  await page.goto('/');
  await control(page, 'Sign in').waitFor();
  await useServer(page, url);
  await field(page, 'Email').fill(email);
  await field(page, 'Password').fill(password);
  await tap(page, 'Sign in');
  await page.getByRole('heading', { name: /^Hello, / }).waitFor();
}
