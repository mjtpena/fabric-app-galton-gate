import { boolean, date, decimal, entity, int, role, set, text, uuid } from '@microsoft/rayfin-core';

/**
 * Customer order scored at checkout.
 * Anyone authenticated can read and import (create); updates are restricted by RLS to the claimed reviewer.
 * Initial claiming and Fraud lead escalation overrides are enforced in the domain layer.
 */
@entity()
@role('authenticated', ['read', 'create'])
@role('authenticated', 'update', {
  policy: (claims, item) => claims.sub.eq(item.reviewerSub),
  exclude: ['orderNo', 'placedAt', 'amount', 'margin', 'buyerSub'],
})
export class ShopOrder {
  @uuid() id!: string;
  @text({ min: 3, max: 20 }) orderNo!: string;
  @date() placedAt!: Date;
  @decimal() amount!: number;
  @decimal() margin!: number;
  @decimal() categoryMedian!: number;
  @text({ min: 2, max: 2 }) country!: string;
  @text({ min: 2, max: 2 }) cardCountry!: string;
  @boolean() shipBillMismatch!: boolean;
  @set('full', 'partial', 'none') avsMatch!: 'full' | 'partial' | 'none';
  @int() accountAgeDays!: number;
  @int() ordersLast24h!: number;
  @boolean() giftOrder!: boolean;
  @int() score!: number;
  @text({ max: 400 }) signals!: string;
  @set('approve', 'review', 'decline') band!: 'approve' | 'review' | 'decline';
  @set('scored', 'in_review', 'approved', 'declined', 'escalated') status!:
    | 'scored'
    | 'in_review'
    | 'approved'
    | 'declined'
    | 'escalated';
  @date() pickWaveAt!: Date;
  @text({ max: 100, optional: true }) buyerSub?: string;
  @text({ max: 100, optional: true }) reviewerSub?: string;
  @text({ max: 100, optional: true }) reviewerName?: string;
  @date({ optional: true }) decidedAt?: Date;
  @text({ max: 30, optional: true }) reasonCode?: string;
}
