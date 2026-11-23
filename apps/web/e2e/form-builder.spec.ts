import { expect, test, type Page } from '@playwright/test';

// The form builder in a real browser: an admin creates a form, adds
// questions, sees a validation error, fixes it, publishes, and starts a new
// draft in which the published ids are locked.

const email = process.env.E2E_ADMIN_EMAIL!;
const password = process.env.E2E_ADMIN_PASSWORD!;

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /^Welcome, / })).toBeVisible();
}

test('build, check and publish a form', async ({ page }) => {
  test.skip(!email || !password, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (pnpm smoke does).');
  const title = `Browser survey ${Date.now()}`;
  const question = (n: number) => page.getByTestId('question').nth(n);

  await signIn(page);

  // A new form.
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Forms' }).click();
  await page.getByRole('link', { name: 'New form' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Create form' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Draft v1' })).toBeVisible();

  // Three questions; ids are made from the text.
  await page.getByRole('button', { name: 'Add question' }).click();
  await question(0).getByLabel('Question text').fill('What problems do you face?');
  await expect(question(0).getByLabel('Question id')).toHaveValue('what_problems_do_you_face');

  await page.getByLabel('New question:').selectOption('number');
  await page.getByRole('button', { name: 'Add question' }).click();
  await question(1).getByLabel('Question text').fill('Household size');
  await question(1).getByLabel('Smallest allowed (optional)').fill('1');

  await page.getByLabel('New question:').selectOption('single_choice');
  await page.getByRole('button', { name: 'Add question' }).click();
  await question(2).getByLabel('Question text').fill('Main water source');
  await question(2).getByLabel('Choice 1 text').fill('Piped water');
  await question(2).getByLabel('Choice 2 text').fill('Well');
  await expect(question(2).getByLabel('Choice 1 id')).toHaveValue('piped_water');

  // A mistake is caught in the browser, next to the field, before sending.
  await question(1).getByLabel('Smallest allowed (optional)').fill('ten');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('alert').first()).toContainText('Please fix the problem marked below.');
  await expect(question(1).locator('.field-error')).toBeVisible();
  await question(1).getByLabel('Smallest allowed (optional)').fill('1');

  // Save, then reorder and publish.
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Draft saved.');
  await question(2).getByRole('button', { name: 'Move question 3 up' }).click();

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Publish v1' }).click();
  await expect(page.getByRole('heading', { name: 'Questions in v1' })).toBeVisible();
  const published = page.locator('.question-list li');
  await expect(published).toHaveCount(3);
  await expect(published.nth(1)).toContainText('Main water source');

  // A new draft: what was published is locked.
  await page.getByRole('button', { name: 'Change this form (new draft)' }).click();
  await expect(page.getByRole('heading', { name: 'Draft v2' })).toBeVisible();
  const size = page.getByTestId('question').filter({ has: page.locator('input[value="household_size"]') });
  await expect(size.getByLabel('Question id')).toHaveAttribute('readonly', '');
  await expect(size.getByLabel('Answer type')).toBeDisabled();
  await expect(size.getByText('Fixed: answers were already collected as Number.')).toBeVisible();
});
