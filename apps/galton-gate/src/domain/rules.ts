import { PermissionError, RuleError } from './errors';

import type { AvsMatch, OrderBand, OrderStatus, RiskRule, ShopOrder } from '../model';
import {
  APPROVE_BELOW,
  BIN_COUNT,
  BIN_WIDTH,
  CHARGEBACK_FEE,
  DECLINE_FROM,
  ESCALATE_DECLINE_AMOUNT,
  GIFT_ACCOUNT_AGE_DAYS,
  HIGH_SCORE_ESCALATION,
  NEXT_WAVE_INTERVAL_MIN,
  PACK_CUTOFF_MIN,
  REVIEW_COST,
  RULE_SPIKE_MULTIPLIER,
  SECOND_REVIEW_AMOUNT,
} from './config';

export interface ScoreableOrder {
  amount: number;
  margin: number;
  categoryMedian: number;
  country: string;
  cardCountry: string;
  shipBillMismatch: boolean;
  avsMatch: AvsMatch;
  accountAgeDays: number;
  ordersLast24h: number;
  giftOrder: boolean;
}

export interface SignalHit {
  code: string;
  label: string;
  points: number;
}

export interface ScoreResult {
  score: number;
  breakdown: SignalHit[];
  signalsText: string;
}

export interface ReviewValueResult {
  fraudProb: number;
  expectedLoss: number;
  expectedGain: number;
  valueOfInfo: number;
  worthHumanReview: boolean;
  autoDecision: 'approved' | 'declined';
}

export interface GateThresholds {
  approveBelow: number;
  declineFrom: number;
}

export interface GateSimulation {
  approveBelow: number;
  declineFrom: number;
  approveCount: number;
  autoApproveReviewCount: number;
  humanReviewCount: number;
  autoDeclineReviewCount: number;
  declineCount: number;
  totalDeclineCount: number;
  expectedLoss: number;
  expectedGain: number;
  reviewCostTotal: number;
  giftDeclineCount: number;
}

export interface RuleFireRate {
  code: string;
  label: string;
  points: number;
  enabled: boolean;
  lastHourCount: number;
  baselinePerHour: number;
  ratio: number;
  spiking: boolean;
}

export function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Determine whether a named signal rule fires for a given order. */
export function ruleFires(code: string, order: ScoreableOrder): boolean {
  switch (code) {
    case 'avs_none':
      return order.avsMatch === 'none';
    case 'avs_partial':
      return order.avsMatch === 'partial';
    case 'ship_bill_mismatch':
      return order.shipBillMismatch;
    case 'gift_pattern':
      return order.shipBillMismatch && order.giftOrder && order.accountAgeDays > GIFT_ACCOUNT_AGE_DAYS;
    case 'velocity_3':
      return order.ordersLast24h >= 3 && order.ordersLast24h < 6;
    case 'velocity_6':
      return order.ordersLast24h >= 6;
    case 'new_account':
      return order.accountAgeDays < 1;
    case 'high_value_3x':
      return order.categoryMedian > 0 && order.amount > order.categoryMedian * 3;
    case 'cross_border':
      return order.cardCountry.toUpperCase() !== order.country.toUpperCase();
    default:
      return false;
  }
}

/** Rule 1: Score = clamp(sum of fired enabled signals, 0, 100) + transparent breakdown. */
export function scoreOrder(order: ScoreableOrder, rules: readonly RiskRule[]): ScoreResult {
  const breakdown: SignalHit[] = [];
  let sum = 0;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (ruleFires(rule.code, order)) {
      breakdown.push({ code: rule.code, label: rule.label, points: rule.points });
      sum += rule.points;
    }
  }
  const score = clampScore(sum);
  const signalsText = breakdown.map((h) => `${h.code}=${h.points}`).join(', ');
  return { score, breakdown, signalsText };
}

/** Parse persisted `code=points` string back into code->points entries. */
export function parseSignals(signalsText: string): Array<{ code: string; points: number }> {
  if (!signalsText.trim()) return [];
  return signalsText
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [code, raw] = part.split('=');
      return { code: code?.trim() ?? '', points: Number(raw ?? 0) };
    })
    .filter((entry) => entry.code.length > 0 && Number.isFinite(entry.points));
}

/** Map a 0–100 score onto one of the 21 five-point Galton bins (0..20). */
export function scoreToBin(score: number): number {
  const clamped = clampScore(score);
  return Math.min(BIN_COUNT - 1, Math.floor(clamped / BIN_WIDTH));
}

/** Rule 2: Classify score into approve / review / decline band. */
export function bandForScore(
  score: number,
  approveBelow = APPROVE_BELOW,
  declineFrom = DECLINE_FROM,
): OrderBand {
  if (score < approveBelow) return 'approve';
  if (score >= declineFrom) return 'decline';
  return 'review';
}

/** Logistic fraud probability p(score) = 1 / (1 + e^(-0.08 * (score - 70))). */
export function fraudProbability(score: number): number {
  return 1 / (1 + Math.exp(-0.08 * (score - 70)));
}

/** Rule 3: Expected value of human review vs automatic decision. */
export function evaluateReviewValue(
  order: Pick<ShopOrder, 'score' | 'amount' | 'margin'>,
  reviewCost = REVIEW_COST,
  chargebackFee = CHARGEBACK_FEE,
): ReviewValueResult {
  const fraudProb = fraudProbability(order.score);
  const expectedLoss = fraudProb * (order.amount + chargebackFee);
  const expectedGain = (1 - fraudProb) * order.margin;
  const valueOfInfo = Math.min(expectedGain, expectedLoss);
  const worthHumanReview = valueOfInfo > reviewCost;
  const autoDecision: 'approved' | 'declined' = expectedGain - expectedLoss >= 0 ? 'approved' : 'declined';
  return {
    fraudProb,
    expectedLoss,
    expectedGain,
    valueOfInfo,
    worthHumanReview,
    autoDecision,
  };
}

/** Decide initial status for a newly scored order given band and VOI rule. */
export function initialOrderOutcome(
  order: Pick<ShopOrder, 'score' | 'amount' | 'margin'>,
  thresholds: GateThresholds = { approveBelow: APPROVE_BELOW, declineFrom: DECLINE_FROM },
): { band: OrderBand; status: OrderStatus; voi: ReviewValueResult } {
  const band = bandForScore(order.score, thresholds.approveBelow, thresholds.declineFrom);
  const voi = evaluateReviewValue(order);
  if (band === 'approve') return { band, status: 'approved', voi };
  if (band === 'decline') return { band, status: 'declined', voi };
  if (voi.worthHumanReview) return { band, status: 'scored', voi };
  return { band, status: voi.autoDecision, voi };
}

/** Rule 4: Minutes remaining until pick wave departure. */
export function pickWaveSlackMin(order: Pick<ShopOrder, 'pickWaveAt'>, now: Date): number {
  return (new Date(order.pickWaveAt).getTime() - now.getTime()) / 60_000;
}

export function isUnresolved(status: OrderStatus): boolean {
  return status === 'scored' || status === 'in_review' || status === 'escalated';
}

/**
 * Rule 4: An unresolved order within PACK_CUTOFF_MIN (15 min) of its pick wave
 * is held to the next wave and never auto-approved.
 */
export function checkPickWaveHold(
  order: Pick<ShopOrder, 'status' | 'pickWaveAt'>,
  now: Date,
  cutoffMin = PACK_CUTOFF_MIN,
): { held: boolean; slackMin: number; nextWaveAt: string } {
  const slackMin = pickWaveSlackMin(order, now);
  const held = isUnresolved(order.status) && slackMin <= cutoffMin;
  const nextWaveAt = held
    ? new Date(new Date(order.pickWaveAt).getTime() + NEXT_WAVE_INTERVAL_MIN * 60_000).toISOString()
    : order.pickWaveAt;
  return { held, slackMin, nextWaveAt };
}

/** Order queue by shortest slack to pick wave first (unresolved first, then decided). */
export function sortQueueBySlack<T extends Pick<ShopOrder, 'pickWaveAt' | 'status' | 'score'>>(
  orders: readonly T[],
  now: Date,
): T[] {
  return [...orders].sort((a, b) => {
    const aOpen = isUnresolved(a.status) ? 0 : 1;
    const bOpen = isUnresolved(b.status) ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    const slackDiff = pickWaveSlackMin(a, now) - pickWaveSlackMin(b, now);
    if (Math.abs(slackDiff) > 0.001) return slackDiff;
    return b.score - a.score;
  });
}

/** Rule 5: Independence & escalation checks. */
export function evaluateDecisionAuthority(
  order: Pick<ShopOrder, 'buyerSub' | 'score' | 'amount' | 'status'>,
  actor: { sub: string; isAdmin: boolean },
  requestedDecision: 'approved' | 'declined',
): { resultingStatus: 'approved' | 'declined' | 'escalated'; escalationReason: string | null } {
  if (order.buyerSub && order.buyerSub === actor.sub) {
    throw new RuleError(
      'SELF_ORDER',
      'Independence rule: you cannot review or decide an order you placed yourself.',
    );
  }
  if (order.status === 'escalated' && !actor.isAdmin) {
    throw new PermissionError('Only a Fraud lead can decide an escalated order.');
  }
  if (!actor.isAdmin) {
    if (
      requestedDecision === 'approved' &&
      order.score >= HIGH_SCORE_ESCALATION &&
      order.amount >= SECOND_REVIEW_AMOUNT
    ) {
      return {
        resultingStatus: 'escalated',
        escalationReason: `Approving a score ≥ ${HIGH_SCORE_ESCALATION} order of $${order.amount.toFixed(0)} (≥ $${SECOND_REVIEW_AMOUNT}) requires Fraud lead sign-off.`,
      };
    }
    if (requestedDecision === 'declined' && order.amount > ESCALATE_DECLINE_AMOUNT) {
      return {
        resultingStatus: 'escalated',
        escalationReason: `Declining an order above $${ESCALATE_DECLINE_AMOUNT} requires Fraud lead sign-off.`,
      };
    }
  }
  return { resultingStatus: requestedDecision, escalationReason: null };
}

/** True when a declined order fits the established gift-buyer pattern. */
export function isGiftPatternDecline(
  order: Pick<ShopOrder, 'status' | 'giftOrder' | 'accountAgeDays'>,
): boolean {
  return order.status === 'declined' && order.giftOrder && order.accountAgeDays > GIFT_ACCOUNT_AGE_DAYS;
}

/** Gate simulator: compute counts and expected economics for any pair of gate thresholds. */
export function simulateGates(
  orders: readonly ShopOrder[],
  approveBelow: number,
  declineFrom: number,
): GateSimulation {
  let approveCount = 0;
  let autoApproveReviewCount = 0;
  let humanReviewCount = 0;
  let autoDeclineReviewCount = 0;
  let declineCount = 0;
  let expectedLoss = 0;
  let expectedGain = 0;
  let reviewCostTotal = 0;
  let giftDeclineCount = 0;

  for (const order of orders) {
    const band = bandForScore(order.score, approveBelow, declineFrom);
    const voi = evaluateReviewValue(order);
    if (band === 'approve') {
      approveCount++;
      expectedLoss += voi.expectedLoss;
      expectedGain += voi.expectedGain;
    } else if (band === 'decline') {
      declineCount++;
      if (order.giftOrder && order.accountAgeDays > GIFT_ACCOUNT_AGE_DAYS) giftDeclineCount++;
    } else if (voi.worthHumanReview) {
      humanReviewCount++;
      reviewCostTotal += REVIEW_COST;
      // Human review catches ~80% of fraud on reviewed orders and preserves legitimate margin
      expectedLoss += voi.expectedLoss * 0.2;
      expectedGain += voi.expectedGain * 0.95;
    } else if (voi.autoDecision === 'approved') {
      autoApproveReviewCount++;
      expectedLoss += voi.expectedLoss;
      expectedGain += voi.expectedGain;
    } else {
      autoDeclineReviewCount++;
      if (order.giftOrder && order.accountAgeDays > GIFT_ACCOUNT_AGE_DAYS) giftDeclineCount++;
    }
  }

  return {
    approveBelow,
    declineFrom,
    approveCount,
    autoApproveReviewCount,
    humanReviewCount,
    autoDeclineReviewCount,
    declineCount,
    totalDeclineCount: declineCount + autoDeclineReviewCount,
    expectedLoss,
    expectedGain,
    reviewCostTotal,
    giftDeclineCount,
  };
}

/** Compute last-hour vs prior-5h hourly firing rates for every peg/rule. */
export function computeRuleRates(
  orders: readonly ShopOrder[],
  rules: readonly RiskRule[],
  now: Date,
): RuleFireRate[] {
  const nowMs = now.getTime();
  const oneHourAgo = nowMs - 60 * 60_000;
  const sixHoursAgo = nowMs - 6 * 60 * 60_000;

  const recentCounts = new Map<string, number>();
  const priorCounts = new Map<string, number>();

  for (const order of orders) {
    const placedMs = new Date(order.placedAt).getTime();
    if (placedMs < sixHoursAgo || placedMs > nowMs + 60_000) continue;
    const isLastHour = placedMs >= oneHourAgo;
    const parsed = parseSignals(order.signals);
    for (const sig of parsed) {
      const target = isLastHour ? recentCounts : priorCounts;
      target.set(sig.code, (target.get(sig.code) ?? 0) + 1);
    }
  }

  return rules.map((rule) => {
    const lastHourCount = recentCounts.get(rule.code) ?? 0;
    const priorTotal = priorCounts.get(rule.code) ?? 0;
    const baselinePerHour = priorTotal / 5;
    const ratio = baselinePerHour > 0 ? lastHourCount / baselinePerHour : lastHourCount > 0 ? 2 : 0;
    const spiking = lastHourCount >= 4 && baselinePerHour > 0 && ratio >= RULE_SPIKE_MULTIPLIER;
    return {
      code: rule.code,
      label: rule.label,
      points: rule.points,
      enabled: rule.enabled,
      lastHourCount,
      baselinePerHour,
      ratio,
      spiking,
    };
  });
}

/** Deterministic Galton bounce vector (+1 right if fired, -1 left if not) across the ordered pegs. */
export function computePegBounces(
  order: Pick<ShopOrder, 'signals'>,
  rules: readonly RiskRule[],
): Array<{ code: string; fired: boolean; dir: 1 | -1 }> {
  const firedSet = new Set(parseSignals(order.signals).map((s) => s.code));
  return rules.map((r) => {
    const fired = firedSet.has(r.code);
    return { code: r.code, fired, dir: fired ? 1 : -1 };
  });
}
