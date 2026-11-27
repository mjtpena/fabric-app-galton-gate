import { expect, test } from '@playwright/test';

import { openApp } from '@x10/shared/e2e';

const LEAD = 'demo-lead-nina';

test('smoke: board loads, creates a chargeback record, and has no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await openApp(page, '/', LEAD);
  await expect(page.getByRole('heading', { name: 'The Galton board' })).toBeVisible();
  await expect(page.getByTestId('galton-canvas')).toBeVisible();

  // Navigate to Ledger and record a new chargeback
  await openApp(page, '/ledger', LEAD);
  await page.getByRole('button', { name: 'Record chargeback' }).click();
  await page.getByLabel('Order number').fill('CM-9901');
  await page.getByLabel('Disputed amount ($)').fill('315');
  await page.getByLabel('Network reason code').fill('10.4-CNP');
  await page.getByRole('button', { name: 'Record', exact: true }).click();

  await expect(page.getByRole('cell', { name: 'CM-9901' })).toBeVisible();
  expect(errors).toEqual([]);
});
