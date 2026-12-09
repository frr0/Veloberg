import { expect, test } from '@playwright/test';

test('the demo opens from the login screen and shows the dashboard', async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on('pageerror', (error) => pageErrors.push(error));

  await page.goto('/');

  const demoButton = page.getByRole('button', { name: /try the demo/i });
  await expect(demoButton).toBeVisible();
  await demoButton.click();

  // The login screen is gone and the dashboard is rendered.
  await expect(demoButton).toBeHidden();
  await expect(page.getByText('Daily Recovery & Readiness')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Power Bests' })).toBeVisible();

  expect(pageErrors).toEqual([]);
});
