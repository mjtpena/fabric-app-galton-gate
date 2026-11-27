import type { DataStore } from '@x10/shared/data';

import { PermissionError, RuleError } from './errors';

import {
  limits,
  type AvsMatch,
  type Chargeback,
  type ReasonCode,
  type RiskRule,
  type Schema,
  type ShopOrder,
} from '../model';
import {
  APPROVE_BELOW,
  DECLINE_FROM,
  GATE_MARKER_KEY,
  REASON_CODES,
} from './config';
import {
  checkPickWaveHold,
  evaluateDecisionAuthority,
  initialOrderOutcome,
  scoreOrder,
  type GateThresholds,
} from './rules';

export interface Actor {
  sub: string;
  displayName: string;
  isAdmin: boolean;
}

export interface BoardSnapshot {
  orders: ShopOrder[];
  rules: RiskRule[];
  chargebacks: Chargeback[];
  thresholds: GateThresholds;
}

export async function loadThresholds(store: DataStore<Schema>): Promise<GateThresholds> {
  const markers = await store.repo('AppMarker').list();
  const rows = markers
    .filter((m) => m.key.startsWith(`${GATE_MARKER_KEY}:`))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const latest = rows[0];
  if (!latest) return { approveBelow: APPROVE_BELOW, declineFrom: DECLINE_FROM };
  const parts = latest.key.slice(GATE_MARKER_KEY.length + 1).split(':');
  const approveBelow = Number(parts[0]);
  const declineFrom = Number(parts[1]);
  if (
    Number.isFinite(approveBelow) &&
    Number.isFinite(declineFrom) &&
    approveBelow >= 5 &&
    declineFrom <= 95 &&
    approveBelow < declineFrom
  ) {
    return { approveBelow, declineFrom };
  }
  return { approveBelow: APPROVE_BELOW, declineFrom: DECLINE_FROM };
}

export async function saveThresholds(
  store: DataStore<Schema>,
  actor: Actor,
  next: GateThresholds,
): Promise<GateThresholds> {
  if (!actor.isAdmin) {
    throw new PermissionError('Only a Fraud lead can save gate thresholds.');
  }
  if (next.approveBelow < 5 || next.declineFrom > 95 || next.approveBelow >= next.declineFrom) {
    throw new RuleError(
      'INVALID_GATES',
      'Approve gate must be at least 5, decline gate at most 95, and approve must stay below decline.',
    );
  }
  const repo = store.repo('AppMarker');
  const key = `${GATE_MARKER_KEY}:${next.approveBelow}:${next.declineFrom}`;
  await repo.create({ key, createdAt: new Date().toISOString() });
  return next;
}

export async function loadBoardSnapshot(store: DataStore<Schema>): Promise<BoardSnapshot> {
  const [orders, rules, chargebacks, thresholds] = await Promise.all([
    store.repo('ShopOrder').list(),
    store.repo('RiskRule').list(),
    store.repo('Chargeback').list(),
    loadThresholds(store),
  ]);
  return { orders, rules, chargebacks, thresholds };
}

export async function claimOrder(
  store: DataStore<Schema>,
  orderId: string,
  actor: Actor,
): Promise<ShopOrder> {
  const repo = store.repo('ShopOrder');
  const order = await repo.get(orderId);
  if (!order) throw new RuleError('NOT_FOUND', 'Order not found.');
  if (order.buyerSub && order.buyerSub === actor.sub) {
    throw new RuleError(
      'SELF_ORDER',
      'Independence rule: you cannot claim or decide an order you placed yourself.',
    );
  }
  if (order.status === 'approved' || order.status === 'declined') {
    throw new RuleError('ALREADY_DECIDED', 'This order has already been decided.');
  }
  if (order.status === 'escalated' && !actor.isAdmin) {
    throw new PermissionError('Only a Fraud lead can claim an escalated order.');
  }
  return repo.update(order.id, {
    status: order.status === 'escalated' ? 'escalated' : 'in_review',
    reviewerSub: actor.sub,
    reviewerName: actor.displayName,
  });
}

export async function decideOrder(
  store: DataStore<Schema>,
  orderId: string,
  actor: Actor,
  decision: 'approved' | 'declined',
  reasonCode: ReasonCode,
  now: Date = new Date(),
): Promise<{ order: ShopOrder; escalated: boolean; escalationReason: string | null }> {
  if (!REASON_CODES.includes(reasonCode)) {
    throw new RuleError('INVALID_REASON', 'Choose a documented reason code before saving.');
  }
  const repo = store.repo('ShopOrder');
  const order = await repo.get(orderId);
  if (!order) throw new RuleError('NOT_FOUND', 'Order not found.');

  const { resultingStatus, escalationReason } = evaluateDecisionAuthority(order, actor, decision);
  const updated = await repo.update(order.id, {
    status: resultingStatus,
    reviewerSub: actor.sub,
    reviewerName: actor.displayName,
    decidedAt: resultingStatus === 'escalated' ? null : now.toISOString(),
    reasonCode,
  });
  return {
    order: updated,
    escalated: resultingStatus === 'escalated',
    escalationReason,
  };
}

/** Rule 4: Hold any unresolved order within PACK_CUTOFF_MIN of its pick wave to the next wave. */
export async function holdOrderToNextWave(
  store: DataStore<Schema>,
  orderId: string,
  now: Date = new Date(),
): Promise<{ order: ShopOrder; held: boolean }> {
  const repo = store.repo('ShopOrder');
  const order = await repo.get(orderId);
  if (!order) throw new RuleError('NOT_FOUND', 'Order not found.');
  const check = checkPickWaveHold(order, now);
  if (!check.held) return { order, held: false };
  const updated = await repo.update(order.id, { pickWaveAt: check.nextWaveAt });
  return { order: updated, held: true };
}

export interface CreateOrderInput {
  orderNo: string;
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
  pickWaveAt: string;
  buyerSub?: string | null;
}

export async function ingestOrder(
  store: DataStore<Schema>,
  input: CreateOrderInput,
  now: Date = new Date(),
): Promise<ShopOrder> {
  const orderNo = input.orderNo.trim().toUpperCase();
  if (orderNo.length < limits.orderNo.min || orderNo.length > limits.orderNo.max) {
    throw new RuleError('INVALID_ORDER_NO', 'Order number must be 3–20 characters.');
  }
  if (!(input.amount > 0) || input.margin < 0) {
    throw new RuleError('INVALID_AMOUNT', 'Order amount must be positive and margin non-negative.');
  }
  const [existing, rules, thresholds] = await Promise.all([
    store.repo('ShopOrder').list(),
    store.repo('RiskRule').list(),
    loadThresholds(store),
  ]);
  if (existing.some((o) => o.orderNo.toUpperCase() === orderNo)) {
    throw new RuleError('DUPLICATE_ORDER', `Order ${orderNo} already exists.`);
  }

  const scored = scoreOrder(input, rules);
  const outcome = initialOrderOutcome(
    { score: scored.score, amount: input.amount, margin: input.margin },
    thresholds,
  );
  return store.repo('ShopOrder').create({
    orderNo,
    placedAt: now.toISOString(),
    amount: input.amount,
    margin: input.margin,
    categoryMedian: input.categoryMedian,
    country: input.country.toUpperCase().slice(0, 2),
    cardCountry: input.cardCountry.toUpperCase().slice(0, 2),
    shipBillMismatch: input.shipBillMismatch,
    avsMatch: input.avsMatch,
    accountAgeDays: input.accountAgeDays,
    ordersLast24h: input.ordersLast24h,
    giftOrder: input.giftOrder,
    score: scored.score,
    signals: scored.signalsText,
    band: outcome.band,
    status: outcome.status,
    pickWaveAt: input.pickWaveAt,
    buyerSub: input.buyerSub ?? null,
    reviewerSub: null,
    reviewerName: null,
    decidedAt: outcome.status === 'approved' || outcome.status === 'declined' ? now.toISOString() : null,
    reasonCode: null,
  });
}

export async function updateRiskRule(
  store: DataStore<Schema>,
  ruleId: string,
  actor: Actor,
  patch: { points?: number; enabled?: boolean; label?: string },
): Promise<RiskRule> {
  if (!actor.isAdmin) {
    throw new PermissionError('Only a Fraud lead can change peg weights or enable rules.');
  }
  if (
    patch.points !== undefined &&
    (patch.points < limits.rulePoints.min || patch.points > limits.rulePoints.max)
  ) {
    throw new RuleError(
      'INVALID_POINTS',
      `Rule points must stay between ${limits.rulePoints.min} and ${limits.rulePoints.max}.`,
    );
  }
  if (
    patch.label !== undefined &&
    (patch.label.trim().length < limits.ruleLabel.min || patch.label.trim().length > limits.ruleLabel.max)
  ) {
    throw new RuleError('INVALID_LABEL', 'Rule label must be 3–80 characters.');
  }
  return store.repo('RiskRule').update(ruleId, {
    ...(patch.points !== undefined ? { points: Math.round(patch.points) } : {}),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
  });
}

export async function recordChargeback(
  store: DataStore<Schema>,
  input: { orderNo: string; amount: number; fee: number; reasonCode: string; receivedAt?: string },
  now: Date = new Date(),
): Promise<Chargeback> {
  const orderNo = input.orderNo.trim().toUpperCase();
  const reasonCode = input.reasonCode.trim().toUpperCase();
  if (orderNo.length < limits.orderNo.min || orderNo.length > limits.orderNo.max) {
    throw new RuleError('INVALID_ORDER_NO', 'Order number must be 3–20 characters.');
  }
  if (reasonCode.length < limits.chargebackReason.min || reasonCode.length > limits.chargebackReason.max) {
    throw new RuleError('INVALID_REASON', 'Chargeback reason code must be 2–20 characters.');
  }
  if (!(input.amount > 0) || input.fee < 0) {
    throw new RuleError('INVALID_AMOUNT', 'Chargeback amount must be positive and fee non-negative.');
  }
  return store.repo('Chargeback').create({
    orderNo,
    amount: input.amount,
    fee: input.fee,
    reasonCode,
    receivedAt: input.receivedAt ?? now.toISOString(),
  });
}
