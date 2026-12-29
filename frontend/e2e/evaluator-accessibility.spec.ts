import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// A disposable development-server Evaluator fixture supplies real session and API data.
// Each task must belong to this Evaluator and use a pass/fail criterion with rationale.
type Fixture = {
  sessionCookie: string;
  tenantId: string;
  draftTaskId: string;
  submitTaskId: string;
  criterionLabel: string;
};
const fixture = JSON.parse(process.env.P40707_FIXTURE ?? '{}') as Partial<Fixture>;
const required = ['sessionCookie', 'tenantId', 'draftTaskId', 'submitTaskId', 'criterionLabel'] as const;

async function authenticated(page: Page) {
  for (const key of required) expect(fixture[key], `P40707_FIXTURE.${key} is required`).toBeTruthy();
  await page.context().addCookies([{
    name: '__Host-evalforge_session', value: fixture.sessionCookie!,
    url: 'http://localhost:3000', secure: true, httpOnly: true, sameSite: 'Lax',
  }]);
}

async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).withTags([
    'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa',
  ]).analyze();
  expect(result.violations).toEqual([]);
}

async function score(page: Page) {
  const control = page.getByRole('combobox', { name: fixture.criterionLabel! });
  await control.selectOption('pass');
  await page.getByRole('textbox', { name: `${fixture.criterionLabel} rationale` }).fill('Fixture evidence');
}

test.describe.serial('authenticated Evaluator journey', () => {
  test('queue, workspace, responsive reflow, and conflict accessibility', async ({ page }) => {
    await authenticated(page);
    const base = `/t/${fixture.tenantId}`;
    await page.goto(`${base}/my-queue`);
    await expect(page.getByRole('heading', { name: 'My evaluation queue' })).toBeVisible();
    await axe(page);
    for (const width of [1280, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.goto(`${base}/evaluation/${fixture.draftTaskId}`);
    await page.getByRole('tab', { name: 'Rubric' }).click();
    await expect(page.getByRole('heading', { name: 'Rubric' })).toBeVisible();
    await page.getByRole('tab', { name: 'Response' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Rubric' })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await axe(page);
    await score(page);
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Draft saved, revision/ })).toBeVisible();
    // A second authenticated tab advances the draft revision while this tab retains its edits.
    const other = await page.context().newPage();
    await other.setViewportSize({ width: 1280, height: 800 });
    await other.goto(`${base}/evaluation/${fixture.draftTaskId}`);
    await score(other);
    await other.getByRole('button', { name: 'Save draft' }).click();
    await expect(other.getByRole('status').filter({ hasText: /Draft saved, revision/ })).toBeVisible();
    await other.close();
    await page.getByRole('textbox', { name: 'Feedback' }).fill('Keep this local edit');
    await page.getByRole('button', { name: 'Save draft' }).click();
    const dialog = page.getByRole('dialog', { name: 'Revision conflict' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Unsaved changes to copy' })).toHaveValue(/Keep this local edit/);
    await axe(page);
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByRole('textbox', { name: 'Feedback' })).toHaveValue('Keep this local edit');
  });

  test('confirmation and submitted History accessibility', async ({ page }) => {
    await authenticated(page);
    const base = `/t/${fixture.tenantId}`;
    await page.goto(`${base}/evaluation/${fixture.submitTaskId}`);
    await score(page);
    await page.getByRole('button', { name: 'Review submission' }).click();
    await page.getByRole('button', { name: 'Confirm submission' }).click();
    const dialog = page.getByRole('dialog', { name: 'Submit this evaluation?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await axe(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Confirm submission' })).toBeFocused();
    await page.getByRole('button', { name: 'Confirm submission' }).click();
    await dialog.getByRole('button', { name: 'Submit final evaluation' }).click();
    await expect(page).toHaveURL(/\/evaluations\/history\//);
    await expect(page.getByText('Read-only submission.', { exact: false })).toBeVisible();
    await axe(page);
    await page.getByRole('link', { name: 'Back to History' }).click();
    await expect(page.getByRole('heading', { name: 'Submission history' })).toBeVisible();
    await axe(page);
  });
});
