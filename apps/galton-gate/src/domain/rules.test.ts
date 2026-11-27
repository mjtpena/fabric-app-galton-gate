import { describe, expect, it } from 'vitest';
import { PermissionError, RuleError } from './errors';

import type { RiskRule, ShopOrder } from '../model';
import { APPROVE_BELOW, CHARGEBACK_FEE, DECLINE_FROM, DEFAULT_RULES, REVIEW_COST } from './config';
import {
  bandForScore,
  checkPickWaveHold,
  computePegBounces,
  computeRuleRates,
  evaluateDecisionAuthority,
  evaluateReviewValue,
  fraudProbability,
  initialOrderOutcome,
  isGiftPatternDecline,
  scoreOrder,
  scoreToBin,
  simulateGates,
  sortQueueBySlack,
} from './rules';

const RULES: RiskRule[] = DEFAULT_RULES.map((r, i) => ({ id: `rule-${i}`, ...r }));

function makeOrder(overrides: Partial<ShopOrder> = {}): ShopOrder {
  return {
    id: 'ord-1',
    orderNo: 'CM-1001',
    placedAt: '2026-11-30T14:00:00.000Z',
    amount: 200,
    margin: 70,
    categoryMedian: 100,
    country: 'US',
    cardCountry: 'US',
    shipBillMismatch: false,
    avsMatch: 'full',
    accountAgeDays: 120,
    ordersLast24h: 1,
    giftOrder: false,
    score: 0,
    signals: '',
    band: 'approve',
    status: 'approved',
    pickWaveAt: '2026-11-30T15:00:00.000Z',
    buyerSub: null,
    reviewerSub: null,
    reviewerName: null,
    decidedAt: null,
    reasonCode: null,
    ...overrides,
  };
}

describe('Galton Gate pure domain rules', () => {
  it('Rule 1: scoreOrder computes exact point breakdown and clamps 0..100', () => {
    const res = scoreOrder(
      {
        amount: 450,
        margin: 150,
        categoryMedian: 100,
        country: 'US',
        cardCountry: 'GB',
        shipBillMismatch: true,
        avsMatch: 'none',
        accountAgeDays: 180,
        ordersLast24h: 3,
        giftOrder: true,
      },
      RULES,
    );
    // avs_none(25) + ship_bill_mismatch(15) + gift_pattern(-10) + velocity_3(20) + high_value_3x(10) + cross_border(20) = 80
    expect(res.score).toBe(80);
    expect(res.breakdown.map((b) => [b.code, b.points])).toEqual([
      ['avs_none', 25],
      ['ship_bill_mismatch', 15],
      ['gift_pattern', -10],
      ['velocity_3', 20],
      ['high_value_3x', 10],
      ['cross_border', 20],
    ]);
    expect(scoreToBin(res.score)).toBe(16);

    // Clamp at 100 when all positive signals fire
    const maxed = scoreOrder(
      {
        amount: 900,
        margin: 250,
        categoryMedian: 100,
        country: 'US',
        cardCountry: 'DE',
        shipBillMismatch: true,
        avsMatch: 'none',
        accountAgeDays: 0,
        ordersLast24h: 8,
        giftOrder: false,
      },
      RULES,
    );
    expect(maxed.score).toBe(100);
    expect(scoreToBin(100)).toBe(20);
  });

  it('Rule 2: bandForScore classifies boundaries accurately', () => {
    expect(bandForScore(APPROVE_BELOW - 1)).toBe('approve');
    expect(bandForScore(APPROVE_BELOW)).toBe('review');
    expect(bandForScore(DECLINE_FROM - 1)).toBe('review');
    expect(bandForScore(DECLINE_FROM)).toBe('decline');
  });

  it('Rule 3: evaluateReviewValue auto-decides review-band orders when VOI <= REVIEW_COST', () => {
    // Low-value review order: score 55, amount $25, margin $9 -> p ≈ 0.231, loss ≈ 11.57, gain ≈ 6.92 -> wait make even smaller
    const smallOrder = { score: 50, amount: 22, margin: 7 };
    const smallEval = evaluateReviewValue(smallOrder);
    expect(smallEval.valueOfInfo).toBeLessThanOrEqual(REVIEW_COST);
    expect(smallEval.worthHumanReview).toBe(false);
    const outcome = initialOrderOutcome(smallOrder);
    expect(outcome.band).toBe('review');
    expect(outcome.status).toBe(smallEval.autoDecision);
    expect(outcome.status).not.toBe('scored');

    // Higher-value review order: score 65, amount $450, margin $150 -> VOI well above $6
    const bigOrder = { score: 65, amount: 450, margin: 150 };
    const bigEval = evaluateReviewValue(bigOrder);
    expect(bigEval.valueOfInfo).toBeGreaterThan(REVIEW_COST);
    expect(bigEval.worthHumanReview).toBe(true);
    expect(initialOrderOutcome(bigOrder).status).toBe('scored');

    // Exact logistic check at score = 70 -> p = 0.5
    expect(fraudProbability(70)).toBeCloseTo(0.5, 6);
    const at70 = evaluateReviewValue({ score: 70, amount: 100, margin: 40 });
    expect(at70.expectedLoss).toBeCloseTo(0.5 * (100 + CHARGEBACK_FEE), 6);
    expect(at70.expectedGain).toBeCloseTo(0.5 * 40, 6);
  });

  it('Rule 4: unresolved order within 15 min of pick wave is held to next wave and never auto-approved', () => {
    const now = new Date('2026-11-30T14:48:00.000Z');
    const urgent = makeOrder({ status: 'in_review', pickWaveAt: '2026-11-30T15:00:00.000Z' }); // 12 min slack
    const hold = checkPickWaveHold(urgent, now);
    expect(hold.held).toBe(true);
    expect(hold.slackMin).toBeCloseTo(12, 3);
    expect(hold.nextWaveAt).toBe('2026-11-30T17:00:00.000Z');

    // Already approved order is not held
    const done = makeOrder({ status: 'approved', pickWaveAt: '2026-11-30T15:00:00.000Z' });
    expect(checkPickWaveHold(done, now).held).toBe(false);

    // Queue sorts by shortest slack among unresolved orders first
    const later = makeOrder({ id: 'ord-2', status: 'scored', pickWaveAt: '2026-11-30T15:40:00.000Z' });
    const sorted = sortQueueBySlack([done, later, urgent], now);
    expect(sorted.map((o) => o.id)).toEqual(['ord-1', 'ord-2', 'ord-1']);
  });

  it('Rule 5: independence blocks self-orders and escalates high-value decisions for non-leads', () => {
    const selfOrder = makeOrder({ buyerSub: 'rev-1', status: 'scored', score: 50, amount: 250 });
    expect(() =>
      evaluateDecisionAuthority(selfOrder, { sub: 'rev-1', isAdmin: false }, 'approved'),
    ).toThrow(RuleError);

    // Approving score >= 70 & amount >= 1500 escalates for reviewer, succeeds for lead
    const highApprove = makeOrder({ status: 'in_review', score: 72, amount: 1600 });
    expect(
      evaluateDecisionAuthority(highApprove, { sub: 'rev-1', isAdmin: false }, 'approved').resultingStatus,
    ).toBe('escalated');
    expect(
      evaluateDecisionAuthority(highApprove, { sub: 'lead-1', isAdmin: true }, 'approved').resultingStatus,
    ).toBe('approved');

    // Declining amount > 2000 escalates for reviewer
    const highDecline = makeOrder({ status: 'in_review', score: 65, amount: 2100 });
    expect(
      evaluateDecisionAuthority(highDecline, { sub: 'rev-1', isAdmin: false }, 'declined').resultingStatus,
    ).toBe('escalated');

    // Non-lead cannot decide already-escalated order
    const escalated = makeOrder({ status: 'escalated', score: 75, amount: 1800 });
    expect(() =>
      evaluateDecisionAuthority(escalated, { sub: 'rev-1', isAdmin: false }, 'approved'),
    ).toThrow(PermissionError);
  });

  it('Gate simulator: moving decline gate from 85 to 70 raises decline count and lowers expected loss', () => {
    const sample: ShopOrder[] = [
      makeOrder({ id: 'a', score: 20, amount: 100, margin: 35 }),
      makeOrder({ id: 'b', score: 55, amount: 300, margin: 100 }),
      makeOrder({ id: 'c', score: 75, amount: 500, margin: 160 }),
      makeOrder({ id: 'd', score: 80, amount: 600, margin: 180, giftOrder: true, accountAgeDays: 200 }),
      makeOrder({ id: 'e', score: 90, amount: 700, margin: 210 }),
    ];
    const at85 = simulateGates(sample, 30, 85);
    const at70 = simulateGates(sample, 30, 70);
    expect(at70.declineCount).toBeGreaterThan(at85.declineCount);
    expect(at70.expectedLoss).toBeLessThan(at85.expectedLoss);
    expect(at70.giftDeclineCount).toBe(1);
    expect(isGiftPatternDecline(makeOrder({ status: 'declined', giftOrder: true, accountAgeDays: 120 }))).toBe(true);
  });

  it('Rule firing rates and deterministic peg bounce paths', () => {
    const now = new Date('2026-11-30T15:00:00.000Z');
    const orders: ShopOrder[] = [
      // 5 fires in last hour
      ...Array.from({ length: 5 }, (_, i) =>
        makeOrder({
          id: `r-${i}`,
          placedAt: new Date(now.getTime() - (i + 5) * 60_000).toISOString(),
          signals: 'cross_border=20, avs_none=25',
        }),
      ),
      // 5 fires across prior 5 hours (= 1/hr baseline -> 5x spike)
      ...Array.from({ length: 5 }, (_, i) =>
        makeOrder({
          id: `p-${i}`,
          placedAt: new Date(now.getTime() - (90 + i * 45) * 60_000).toISOString(),
          signals: 'cross_border=20',
        }),
      ),
    ];
    const rates = computeRuleRates(orders, RULES, now);
    const cbRate = rates.find((r) => r.code === 'cross_border')!;
    expect(cbRate.lastHourCount).toBe(5);
    expect(cbRate.baselinePerHour).toBeCloseTo(1, 3);
    expect(cbRate.spiking).toBe(true);

    const bounces = computePegBounces(orders[0], RULES);
    expect(bounces.find((b) => b.code === 'cross_border')?.dir).toBe(1);
    expect(bounces.find((b) => b.code === 'new_account')?.dir).toBe(-1);
  });
});
