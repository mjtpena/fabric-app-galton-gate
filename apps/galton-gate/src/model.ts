/**
 * App data types and runtime entity definitions.
 * Mirrored 1:1 with rayfin/data/*.ts. Dates are ISO strings; optional fields are `| null`.
 */
import type { EntityDefs } from '@x10/shared/data';
import { AppMarkerDef, PersonDef, type AppMarker, type Person } from '@x10/shared/identity';

export const limits = {
  orderNo: { min: 3, max: 20 },
  country: { min: 2, max: 2 },
  signals: { max: 400 },
  ruleCode: { min: 2, max: 30 },
  ruleLabel: { min: 3, max: 80 },
  rulePoints: { min: -30, max: 60 },
  chargebackReason: { min: 2, max: 20 },
} as const;

export type AvsMatch = 'full' | 'partial' | 'none';
export type OrderBand = 'approve' | 'review' | 'decline';
export type OrderStatus = 'scored' | 'in_review' | 'approved' | 'declined' | 'escalated';
export type ReasonCode =
  | 'legit_gift'
  | 'verified_contact'
  | 'stolen_card'
  | 'address_risk'
  | 'friendly_fraud_risk'
  | 'other';

export interface ShopOrder {
  id: string;
  orderNo: string;
  placedAt: string;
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
  score: number;
  signals: string;
  band: OrderBand;
  status: OrderStatus;
  pickWaveAt: string;
  buyerSub: string | null;
  reviewerSub: string | null;
  reviewerName: string | null;
  decidedAt: string | null;
  reasonCode: ReasonCode | null;
}

export interface RiskRule {
  id: string;
  code: string;
  label: string;
  points: number;
  enabled: boolean;
}

export interface Chargeback {
  id: string;
  orderNo: string;
  amount: number;
  fee: number;
  receivedAt: string;
  reasonCode: string;
}

export type Schema = {
  Person: Person;
  AppMarker: AppMarker;
  ShopOrder: ShopOrder;
  RiskRule: RiskRule;
  Chargeback: Chargeback;
};

export const defs: EntityDefs<Schema> = {
  Person: PersonDef,
  AppMarker: AppMarkerDef,
  ShopOrder: {
    name: 'ShopOrder',
    fields: {
      id: 'uuid',
      orderNo: 'text',
      placedAt: 'date',
      amount: 'decimal',
      margin: 'decimal',
      categoryMedian: 'decimal',
      country: 'text',
      cardCountry: 'text',
      shipBillMismatch: 'bool',
      avsMatch: 'text',
      accountAgeDays: 'int',
      ordersLast24h: 'int',
      giftOrder: 'bool',
      score: 'int',
      signals: 'text',
      band: 'text',
      status: 'text',
      pickWaveAt: 'date',
      buyerSub: 'text',
      reviewerSub: 'text',
      reviewerName: 'text',
      decidedAt: 'date',
      reasonCode: 'text',
    },
  },
  RiskRule: {
    name: 'RiskRule',
    fields: {
      id: 'uuid',
      code: 'text',
      label: 'text',
      points: 'int',
      enabled: 'bool',
    },
  },
  Chargeback: {
    name: 'Chargeback',
    fields: {
      id: 'uuid',
      orderNo: 'text',
      amount: 'decimal',
      fee: 'decimal',
      receivedAt: 'date',
      reasonCode: 'text',
    },
  },
};
