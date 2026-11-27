import { expect, test } from '@playwright/test';

import { openApp } from '@x10/shared/e2e';

const LEAD = 'demo-lead-nina';
const DEVON = 'demo-reviewer-devon';

test.describe('Galton Gate acceptance criteria & centrepiece', () => {
  test('Centrepiece: renders, switches lens, focuses Today item, toggles list view, and ?nowebgl SVG fallback', async ({
    page,
  }, info) => {
    const phone = info.project.name === 'phone';
    await openApp(page, '/', LEAD);
    await expect(page.getByTestId('galton-canvas')).toBeVisible();

    // Switch lens to Slack
    await page.getByRole('radiogroup', { name: 'Lens' }).getByRole('radio', { name: /Slack/ }).click();
    await expect(page.getByRole('radiogroup', { name: 'Lens' }).getByRole('radio', { name: /Slack/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Click Today item (on phone, selecting auto-closes the Today sheet)
    if (phone) {
      await page.getByRole('button', { name: /^Today/ }).click();
    }
    await page.getByRole('button', { name: /Orders under 30m pick-wave slack/ }).click();
    await expect(page.getByTestId('stage-order-card')).toBeVisible();

    // Toggle to Queue list view
    await page.getByRole('radio', { name: 'Queue' }).click();
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByRole('link', { name: 'CM-1001' })).toBeVisible();

    // ?nowebgl SVG fallback
    await page.goto('/?nowebgl=1#/');
    await expect(page.getByTestId('galton-svg')).toBeVisible();
  });

  test('AC1: scoreOrder breakdown on Review bench matches seeded order and board bin', async ({ page }) => {
    await openApp(page, '/bench', LEAD);
    // CM-1001 is first by shortest slack: avs_none(+25) + ship_bill_mismatch(+15) + high_value_3x(+10) = 50 -> Bin #10
    await expect(page.getByTestId('bench-order-no')).toHaveText('CM-1001');
    await expect(page.getByText('Bin #10 of 20')).toBeVisible();
    await expect(page.getByTestId('signal-row-avs_none')).toContainText('+25');
    await expect(page.getByTestId('signal-row-ship_bill_mismatch')).toContainText('+15');
    await expect(page.getByTestId('signal-row-high_value_3x')).toContainText('+10');
  });

  test('AC2: review-band order with VOI under $6.00 is auto-decided and never enters human queue', async ({ page }) => {
    await openApp(page, '/bench', LEAD);
    await page.getByRole('button', { name: 'Score order' }).click();
    await page.getByLabel('Order number').fill('CM-VOI-LOW');
    await page.getByLabel('Amount ($)').fill('22');
    await page.getByLabel('Margin ($)').fill('7');
    await page.getByLabel('AVS match').selectOption('none');
    await page.getByRole('button', { name: 'Score & route' }).click();

    // Score is 40 (review band), VOI < $6.00 -> auto-decided (declined or approved, NOT scored/in_review)
    await expect(page.getByTestId('bench-order-no')).toHaveText('CM-VOI-LOW');
    await expect(page.getByTestId('bench-status')).not.toHaveText(/scored|in review/i);
  });

  test('AC3: reviewer cannot decide an order they placed; bench shows independence rule', async ({ page }) => {
    await openApp(page, '/bench', DEVON);
    // CM-1004 is seeded with buyerSub = demo-reviewer-devon
    await page.getByText('CM-1004').click();
    await expect(page.getByTestId('bench-order-no')).toHaveText('CM-1004');
    await expect(page.getByTestId('self-order-guard')).toBeVisible();
    await expect(page.getByTestId('bench-approve')).toBeDisabled();
    await expect(page.getByTestId('bench-decline')).toBeDisabled();
  });

  test('AC4: unresolved order within 15 minutes of pick wave is held to next wave, not approved', async ({ page }) => {
    await openApp(page, '/bench', LEAD);
    // CM-1001 has 11 minutes slack (<= 15m cutoff)
    await expect(page.getByTestId('bench-order-no')).toHaveText('CM-1001');
    await expect(page.getByTestId('wave-hold-callout')).toBeVisible();
    await page.getByRole('button', { name: 'Move to next wave (+2h)' }).click();
    // Held to next wave (+2h) and remains unresolved (not auto-approved)
    await expect(page.getByTestId('bench-status')).not.toHaveText(/approved/i);
  });

  test('AC5: moving decline gate from 85 to 70 updates simulator counts and expected loss without saving until lead confirms', async ({
    page,
  }) => {
    await openApp(page, '/gates', LEAD);
    const declineStat = page.getByTestId('sim-decline-count');
    const lossStat = page.getByTestId('sim-expected-loss');
    const beforeDecline = await declineStat.textContent();
    const beforeLoss = await lossStat.textContent();

    // Move decline gate slider from 85 to 70
    await page.getByTestId('gate-decline-slider').fill('70');
    await expect(declineStat).not.toHaveText(beforeDecline ?? '');
    await expect(lossStat).not.toHaveText(beforeLoss ?? '');

    // Reload without confirming -> saved threshold remains 85
    await page.reload();
    await expect(page.getByTestId('gate-decline-slider')).toHaveValue('85');

    // Now move to 70 and confirm as Fraud lead -> persists across reload
    await page.getByTestId('gate-decline-slider').fill('70');
    await page.getByTestId('confirm-gates-btn').click();
    await page.reload();
    await expect(page.getByTestId('gate-decline-slider')).toHaveValue('70');
  });
});
