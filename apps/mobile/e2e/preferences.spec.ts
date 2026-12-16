import { expect, test } from '@playwright/test';

// Phase 10: the same preferences as on the dashboard, on the app's account
// screen. Saved to the account (checked through the API, as the dashboard
// reads them), and unchanged when there is no connection to save with.

const email = process.env.E2E_ENUM_EMAIL ?? '';
const password = process.env.E2E_ENUM_PASSWORD ?? '';
const apiUrl = process.env.E2E_API_URL ?? '';

test('preferences: shown at once, saved to the account, unchanged while offline', async ({ page, request }) => {
  test.skip(!email || !password || !apiUrl, 'Set E2E_ENUM_EMAIL, E2E_ENUM_PASSWORD and E2E_API_URL (pnpm smoke does).');
  const login = await request.post(`${apiUrl}/auth/login`, { data: { email, password } });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const saved = async () => (await request.get(`${apiUrl}/me/preferences`, { headers: { Authorization: `Bearer ${accessToken}` } })).json();

  await page.goto('/');
  await page.getByLabel('Server address').fill(apiUrl);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /^Hello, / })).toBeVisible();
  await page.getByRole('link', { name: /^Your account/ }).click();

  const card = page.getByTestId('preferences');
  const colour = () => card.evaluate((element) => getComputedStyle(element).backgroundColor);
  await card.getByRole('radio', { name: 'Light' }).click();
  await expect(card.getByTestId('preferences-outcome')).toHaveText('Saved.');
  const light = await colour();
  await card.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(colour).not.toBe(light);
  await expect.poll(saved).toMatchObject({ theme: 'dark' });

  await card.getByRole('radio', { name: 'Extra large' }).click();
  await expect.poll(saved).toMatchObject({ theme: 'dark', textSize: 'extra_large' });
  await card.getByRole('button', { name: 'Change the time zone' }).click();
  await card.getByLabel('Search, e.g. Lagos').fill('lagos');
  await card.getByRole('radio', { name: 'Africa/Lagos' }).click();
  await expect(card.getByTestId('time-zone')).toHaveText('Africa/Lagos');
  await expect.poll(saved).toMatchObject({ timeZone: 'Africa/Lagos' });

  // Offline: it stays as chosen, and a change explains why it can't be saved.
  // (Opening the app again offline is tested in preferences.test.ts: this web
  // build forgets the sign-in on a reload, a phone doesn't.)
  const dark = await colour();
  await page.context().setOffline(true);
  await card.getByRole('radio', { name: 'Light' }).click();
  await expect(card.getByTestId('preferences-outcome')).toContainText("Can't reach the server");
  expect(await colour()).toBe(dark);
  await page.context().setOffline(false);
});
