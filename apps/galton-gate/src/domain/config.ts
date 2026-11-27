import type { ReasonCode } from '../model';

/** Spec thresholds & business constants for Galton Gate. */
export const APPROVE_BELOW = 30;
export const DECLINE_FROM = 85;
export const CHARGEBACK_FEE = 25;
export const REVIEW_COST = 6;
export const PACK_CUTOFF_MIN = 15;
export const SECOND_REVIEW_AMOUNT = 1500;
export const ESCALATE_DECLINE_AMOUNT = 2000;

export const URGENT_SLACK_MIN = 30;
export const GIFT_ACCOUNT_AGE_DAYS = 90;
export const HIGH_SCORE_ESCALATION = 70;
export const NEXT_WAVE_INTERVAL_MIN = 120;
export const RULE_SPIKE_MULTIPLIER = 2.0;

export const BIN_WIDTH = 5;
export const BIN_COUNT = 21; // 0..20 covering 0-4, 5-9, ..., 95-99, 100

export const GATE_MARKER_KEY = 'galton-gate:thresholds:v1';

export interface DefaultRuleDef {
  code: string;
  label: string;
  points: number;
  enabled: boolean;
}

export const DEFAULT_RULES: readonly DefaultRuleDef[] = [
  { code: 'avs_none', label: 'AVS no match', points: 25, enabled: true },
  { code: 'avs_partial', label: 'AVS partial match', points: 10, enabled: true },
  { code: 'ship_bill_mismatch', label: 'Ship address differs from billing', points: 15, enabled: true },
  { code: 'gift_pattern', label: 'Known gift buyer (acct > 90d)', points: -10, enabled: true },
  { code: 'velocity_3', label: 'Velocity 3–5 orders in 24h', points: 20, enabled: true },
  { code: 'velocity_6', label: 'Velocity 6+ orders in 24h', points: 35, enabled: true },
  { code: 'new_account', label: 'Account under 1 day old', points: 15, enabled: true },
  { code: 'high_value_3x', label: 'Amount above 3× category median', points: 10, enabled: true },
  { code: 'cross_border', label: 'Card country differs from ship', points: 20, enabled: true },
] as const;

export const REASON_LABELS: Record<ReasonCode, string> = {
  legit_gift: 'Legitimate gift order',
  verified_contact: 'Verified with buyer',
  stolen_card: 'Suspected stolen card',
  address_risk: 'High-risk shipping address',
  friendly_fraud_risk: 'Friendly fraud risk',
  other: 'Other documented reason',
};

export const REASON_CODES: readonly ReasonCode[] = [
  'legit_gift',
  'verified_contact',
  'stolen_card',
  'address_risk',
  'friendly_fraud_risk',
  'other',
];
