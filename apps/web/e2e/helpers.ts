import { expect, type Page } from '@playwright/test';

export const admin = {
  email: process.env.E2E_ADMIN_EMAIL ?? '',
  password: process.env.E2E_ADMIN_PASSWORD ?? '',
};

/**
 * Fills the login form and signs in. Waits for the page to finish loading
 * its scripts first, and checks the fields hold what was typed: a robot can
 * type before the page is ready, and lose what it typed (people can't).
 */
export async function fillLogin(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await expect(page.getByLabel('Password')).toHaveValue(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function signIn(page: Page) {
  await fillLogin(page, admin.email, admin.password);
  await expect(page.getByRole('heading', { name: /^Welcome, / })).toBeVisible();
}

/** The project the smoke test set up for the research lead (E2E_PROJECT_NAME). */
export const projectName = process.env.E2E_PROJECT_NAME ?? '';

/** From the home page, opens a project and its forms. */
export async function openProjectForms(page: Page, name = projectName) {
  await page.goto('/');
  await page.getByTestId('project-row').getByRole('link', { name, exact: true }).click();
  await expect(page.getByTestId('project-name')).toHaveText(name);
  await page.getByRole('navigation', { name: 'Project sections' }).getByRole('link', { name: 'Forms' }).click();
}
