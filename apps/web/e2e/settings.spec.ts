import { expect, test, type Page } from '@playwright/test';
import { admin, openProjectForms, projectName, signIn } from './helpers';

// Phase 10 in a real browser: preferences (they change how every page looks),
// and the two AI switches (the platform owner's, then the project's). It never
// starts an analysis, and leaves both switches off.

const formTitle = process.env.E2E_DATA_FORM_TITLE ?? '';

test('preferences: dates, colours and text size change at once, everywhere, and stay', async ({ page }) => {
  test.skip(!admin.email || !admin.password, 'Set E2E_ADMIN_* (pnpm smoke does).');
  await signIn(page);
  const html = page.locator('html');
  await page.goto('/account');
  await page.waitForLoadState('networkidle');
  const form = page.getByRole('form', { name: 'Preferences' });
  await expect(html).toHaveAttribute('lang', 'en');
  // English is the only language for now.
  await expect(form.getByLabel('Language').locator('option')).toHaveText(['English']);

  await form.getByLabel('Colours').selectOption('dark');
  await form.getByLabel('Text size').selectOption('large');
  await form.getByLabel('Time zone').selectOption('Asia/Tokyo');
  await form.getByLabel('Dates').selectOption('iso');
  await form.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByTestId('preferences-outcome')).toHaveText('Preferences saved.');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(html).toHaveAttribute('data-text-size', 'large');

  // On another page too, after a full reload: dates as chosen, e.g. 2026-11-24.
  await page.goto('/users');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('user-row').first()).toContainText(/\d{4}-\d{2}-\d{2}/);

  // Back to how it was.
  await page.goto('/account');
  await page.waitForLoadState('networkidle');
  await expect(form.getByLabel('Time zone')).toHaveValue('Asia/Tokyo');
  await form.getByLabel('Colours').selectOption('system');
  await form.getByLabel('Text size').selectOption('normal');
  await form.getByLabel('Time zone').selectOption('');
  await form.getByLabel('Dates').selectOption('text');
  await form.getByRole('button', { name: 'Save preferences' }).click();
  await expect(html).toHaveAttribute('data-theme', 'system');
  await expect(page.getByTestId('preferences-outcome')).toHaveText('Preferences saved.');
});

/** The preview page of the survey's "Notes" question, where an analysis would start. */
async function openPreview(page: Page) {
  await openProjectForms(page);
  await page.getByRole('link', { name: formTitle }).click();
  await page.getByRole('navigation', { name: 'Form sections' }).getByRole('link', { name: 'AI themes' }).click();
  await page.getByRole('listitem').filter({ hasText: 'Notes' }).getByRole('link', { name: 'Preview and analyse' }).click();
  await expect(page.getByRole('heading', { name: 'Preview: Notes' })).toBeVisible();
  return page.getByRole('button', { name: 'Run the analysis' });
}

async function openProjectSettings(page: Page) {
  await openProjectForms(page);
  await page.getByRole('navigation', { name: 'Project sections' }).getByRole('link', { name: 'Settings' }).click();
  return page.getByRole('region', { name: 'AI themes' });
}

test('AI themes: off until the platform owner and then a research lead turn them on; the record stays', async ({ page }) => {
  test.skip(!admin.email || !admin.password || !projectName || !formTitle, 'Set E2E_ADMIN_*, E2E_PROJECT_NAME and E2E_DATA_FORM_TITLE (pnpm smoke does).');
  await signIn(page);

  // Off everywhere: the preview can be read, but nothing can start.
  await expect(await openPreview(page)).toBeDisabled();
  await expect(page.getByTestId('ai-blocked')).toContainText('turned off on this server by the platform owner');
  let settings = await openProjectSettings(page);
  await expect(settings.getByTestId('ai-cannot-turn-on')).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Turn on AI themes for this project' })).toHaveCount(0);

  // The platform owner's panel is collapsed, and shows the service and model, never the key.
  await page.goto('/users');
  await page.waitForLoadState('networkidle');
  const panel = page.getByTestId('ai-panel');
  await expect(panel.getByTestId('ai-status')).toBeHidden();
  await expect(page.getByTestId('email-panel').getByRole('button')).toHaveCount(0);
  await panel.locator('summary').click();
  await expect(panel.getByTestId('ai-status')).toHaveText('Off');
  await expect(panel.getByText('Set on the server')).toBeVisible();
  await panel.getByRole('button', { name: 'Turn on AI themes' }).click();
  await expect(panel.getByTestId('ai-status')).toHaveText('On');
  await panel.getByLabel('Analyses per project in 24 hours').fill('3');
  await panel.getByRole('button', { name: 'Save limit' }).click();
  await expect(panel.getByText('Limit saved.')).toBeVisible();
  expect(await page.content()).not.toContain('smoke-not-a-real-key');

  // Still off for the project, until its research lead confirms.
  await expect(await openPreview(page)).toBeDisabled();
  await expect(page.getByTestId('ai-blocked')).toContainText('off for this project');
  settings = await openProjectSettings(page);
  await page.waitForLoadState('networkidle');
  const statement = settings.getByTestId('ai-statement');
  await expect(statement).toHaveText(
    /^Participant answers, notes and transcripts, with recognised personal details removed, will be sent to OpenAI\. My consent forms and ethics approval allow this\.$/,
  );
  // Without the tick, the browser doesn't even send the form.
  await settings.getByRole('button', { name: 'Turn on AI themes for this project' }).click();
  await expect(settings.getByTestId('project-ai-status')).toContainText('Off for this project');
  await settings.getByRole('checkbox').check();
  await settings.getByRole('button', { name: 'Turn on AI themes for this project' }).click();
  await expect(settings.getByTestId('project-ai-status')).toContainText('On for this project');
  await expect(settings.getByTestId('project-ai-status')).toContainText('0 of 3 analyses used');
  await expect(settings.getByTestId('ai-record').locator('tbody tr').first()).toContainText('Turned on (OpenAI)');

  // Now an analysis could start (this test never clicks it).
  await expect(await openPreview(page)).toBeEnabled();
  await expect(page.getByTestId('ai-blocked')).toHaveCount(0);

  // Off again, for the project and for the server; the record keeps both.
  settings = await openProjectSettings(page);
  await page.waitForLoadState('networkidle');
  page.once('dialog', (dialog) => dialog.accept());
  await settings.getByRole('button', { name: 'Turn off' }).click();
  await expect(settings.getByTestId('project-ai-status')).toContainText('Off for this project');
  await expect(settings.getByTestId('ai-record').locator('tbody tr').first()).toContainText('Turned off');
  await page.goto('/users');
  await page.waitForLoadState('networkidle');
  await panel.locator('summary').click();
  page.once('dialog', (dialog) => dialog.accept());
  await panel.getByRole('button', { name: 'Turn off AI themes' }).click();
  await expect(panel.getByTestId('ai-status')).toHaveText('Off');
});
