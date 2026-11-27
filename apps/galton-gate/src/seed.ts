import type { DataStore } from '@x10/shared/data';
import type { SeedContext } from '@x10/shared/runtime';

import type { AvsMatch, OrderStatus, ReasonCode, RiskRule, Schema } from './model';
import { CHARGEBACK_FEE, DEFAULT_RULES } from './domain/config';
import { initialOrderOutcome, scoreOrder } from './domain/rules';

/** Deterministic Mulberry32 PRNG keyed on a constant seed. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addMinutes(base: Date, mins: number): string {
  return new Date(base.getTime() + mins * 60_000).toISOString();
}

interface OrderBlueprint {
  orderNo: string;
  minsAgo: number;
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
  waveInMins: number;
  buyerSub?: string | null;
  forceStatus?: OrderStatus;
  reviewerSub?: string | null;
  reviewerName?: string | null;
  reasonCode?: ReasonCode | null;
}

/**
 * Deterministic Cyber Monday seed:
 * - 9 named RiskRules
 * - 120 ShopOrders over the last 6 hours:
 *   - 14 in human review (scored / in_review), 3 with < 30 min slack to next wave (1 within 12 min cutoff)
 *   - 2 escalated awaiting Fraud lead
 *   - 8 declined orders fitting the established gift-buyer pattern (giftOrder && accountAgeDays > 90)
 *   - 1 staff purchase by Reviewer Devon (buyerSub = devon.sub) in the review queue to prove independence
 *   - Spiking `cross_border` and `velocity_6` rules in the last hour (>= 2× baseline)
 * - 6 Chargebacks, 2 of them on approved orders
 */
export async function seed(store: DataStore<Schema>, ctx: SeedContext): Promise<void> {
  const [lead, devon, priya] = ctx.people;
  const rand = mulberry32(20261130);

  // 1. Seed the 9 RiskRules
  const ruleRepo = store.repo('RiskRule');
  const rules: RiskRule[] = [];
  for (const def of DEFAULT_RULES) {
    const created = await ruleRepo.create({
      code: def.code,
      label: def.label,
      points: def.points,
      enabled: def.enabled,
    });
    rules.push(created);
  }

  const blueprints: OrderBlueprint[] = [];
  let seq = 1001;
  const nextOrderNo = () => `CM-${seq++}`;

  // A. 14 human-review orders (worthHumanReview = true, score in 30..84)
  // First 3 have < 30 min slack (1 is at 11 min = inside 15-min pack cutoff!)
  blueprints.push(
    {
      orderNo: nextOrderNo(),
      minsAgo: 18,
      amount: 420,
      margin: 145,
      categoryMedian: 110,
      country: 'US',
      cardCountry: 'US',
      shipBillMismatch: true,
      avsMatch: 'none',
      accountAgeDays: 14,
      ordersLast24h: 1,
      giftOrder: true,
      waveInMins: 11, // Under 15-min cutoff -> held to next wave
      forceStatus: 'in_review',
      reviewerSub: devon.sub,
      reviewerName: devon.displayName,
    },
    {
      orderNo: nextOrderNo(),
      minsAgo: 24,
      amount: 680,
      margin: 210,
      categoryMedian: 160,
      country: 'US',
      cardCountry: 'CA',
      shipBillMismatch: true,
      avsMatch: 'partial',
      accountAgeDays: 42,
      ordersLast24h: 3,
      giftOrder: true,
      waveInMins: 21, // < 30 min urgent slack
      forceStatus: 'scored',
    },
    {
      orderNo: nextOrderNo(),
      minsAgo: 32,
      amount: 540,
      margin: 185,
      categoryMedian: 140,
      country: 'US',
      cardCountry: 'GB',
      shipBillMismatch: true,
      avsMatch: 'partial',
      accountAgeDays: 0,
      ordersLast24h: 2,
      giftOrder: false,
      waveInMins: 27, // < 30 min urgent slack
      forceStatus: 'scored',
    },
    // Staff order placed by Devon (proves Rule 5 independence in UI & E2E)
    {
      orderNo: nextOrderNo(),
      minsAgo: 40,
      amount: 495,
      margin: 160,
      categoryMedian: 120,
      country: 'US',
      cardCountry: 'US',
      shipBillMismatch: true,
      avsMatch: 'none',
      accountAgeDays: 22,
      ordersLast24h: 1,
      giftOrder: true,
      waveInMins: 58,
      buyerSub: devon.sub,
      forceStatus: 'scored',
    },
  );

  // Remaining 10 human-review orders (waveInMins 45..115)
  for (let i = 0; i < 10; i++) {
    const isClaimed = i < 4;
    const claimer = i % 2 === 0 ? devon : priya;
    blueprints.push({
      orderNo: nextOrderNo(),
      minsAgo: 12 + i * 19,
      amount: 310 + Math.round(rand() * 580),
      margin: 105 + Math.round(rand() * 190),
      categoryMedian: 95 + Math.round(rand() * 40),
      country: 'US',
      cardCountry: i % 3 === 0 ? 'GB' : i % 3 === 1 ? 'CA' : 'US',
      shipBillMismatch: i % 2 === 0,
      avsMatch: i % 2 === 0 ? 'partial' : 'none',
      accountAgeDays: i % 4 === 0 ? 0 : 12 + Math.round(rand() * 80),
      ordersLast24h: i % 3 === 0 ? 3 : 1,
      giftOrder: i % 2 === 0,
      waveInMins: 46 + i * 7,
      forceStatus: isClaimed ? 'in_review' : 'scored',
      reviewerSub: isClaimed ? claimer.sub : null,
      reviewerName: isClaimed ? claimer.displayName : null,
    });
  }

  // B. 2 Escalated orders awaiting Fraud lead
  blueprints.push(
    {
      orderNo: nextOrderNo(),
      minsAgo: 28,
      amount: 1890,
      margin: 590,
      categoryMedian: 420,
      country: 'US',
      cardCountry: 'DE',
      shipBillMismatch: true,
      avsMatch: 'none',
      accountAgeDays: 18,
      ordersLast24h: 3,
      giftOrder: true,
      waveInMins: 42,
      forceStatus: 'escalated',
      reviewerSub: devon.sub,
      reviewerName: devon.displayName,
      reasonCode: 'legit_gift',
    },
    {
      orderNo: nextOrderNo(),
      minsAgo: 46,
      amount: 2480,
      margin: 740,
      categoryMedian: 510,
      country: 'US',
      cardCountry: 'FR',
      shipBillMismatch: true,
      avsMatch: 'partial',
      accountAgeDays: 0,
      ordersLast24h: 4,
      giftOrder: false,
      waveInMins: 64,
      forceStatus: 'escalated',
      reviewerSub: priya.sub,
      reviewerName: priya.displayName,
      reasonCode: 'stolen_card',
    },
  );

  // C. 8 Declined orders that fit the established gift-buyer pattern (giftOrder && accountAgeDays > 90)
  // They score high enough to be declined (e.g. avs_none 25 + ship_bill 15 - gift 10 + velocity_6 35 + cross_border 20 + high_value_3x 10 = 95)
  for (let i = 0; i < 8; i++) {
    blueprints.push({
      orderNo: nextOrderNo(),
      minsAgo: 15 + i * 32,
      amount: 520 + i * 75,
      margin: 165 + i * 22,
      categoryMedian: 130,
      country: 'US',
      cardCountry: i % 2 === 0 ? 'CA' : 'GB',
      shipBillMismatch: true,
      avsMatch: 'none',
      accountAgeDays: 140 + i * 65,
      ordersLast24h: 6 + (i % 3),
      giftOrder: true,
      waveInMins: 80 + i * 10,
      forceStatus: 'declined',
      reviewerSub: i < 2 ? lead.sub : null,
      reviewerName: i < 2 ? lead.displayName : null,
      reasonCode: i < 2 ? 'address_risk' : null,
    });
  }

  // D. 2 Approved orders that will later have chargebacks filed against them
  const approvedCbOrder1 = nextOrderNo();
  const approvedCbOrder2 = nextOrderNo();
  blueprints.push(
    {
      orderNo: approvedCbOrder1,
      minsAgo: 210,
      amount: 340,
      margin: 112,
      categoryMedian: 120,
      country: 'US',
      cardCountry: 'US',
      shipBillMismatch: false,
      avsMatch: 'partial',
      accountAgeDays: 25,
      ordersLast24h: 1,
      giftOrder: false,
      waveInMins: -60,
      forceStatus: 'approved',
      reviewerSub: devon.sub,
      reviewerName: devon.displayName,
      reasonCode: 'verified_contact',
    },
    {
      orderNo: approvedCbOrder2,
      minsAgo: 260,
      amount: 615,
      margin: 195,
      categoryMedian: 180,
      country: 'US',
      cardCountry: 'US',
      shipBillMismatch: true,
      avsMatch: 'full',
      accountAgeDays: 110,
      ordersLast24h: 1,
      giftOrder: true,
      waveInMins: -90,
      forceStatus: 'approved',
      reviewerSub: priya.sub,
      reviewerName: priya.displayName,
      reasonCode: 'legit_gift',
    },
  );

  // E. 94 remaining orders (total = 14 + 2 + 8 + 2 + 94 = 120) distributed across the 6-hour window
  // Include a genuine spike in `cross_border` and `velocity_6` during the last 60 minutes
  const countries = ['US', 'CA', 'GB', 'DE', 'AU'];
  for (let i = 0; i < 94; i++) {
    const inLastHour = i < 24;
    const minsAgo = inLastHour
      ? 3 + Math.round(rand() * 54)
      : 65 + Math.round(rand() * 290);

    // Shape the distribution so the Galton board forms a clear, rich Cyber Monday histogram across bins 0..20
    const bucketRoll = rand();
    let avsMatch: AvsMatch = 'full';
    let shipBillMismatch = false;
    let accountAgeDays = 180 + Math.round(rand() * 400);
    let ordersLast24h = 1;
    let giftOrder = rand() < 0.35;
    let cardCountry = 'US';
    let amount = 65 + Math.round(rand() * 240);
    const categoryMedian = 90 + Math.round(rand() * 45);

    if (bucketRoll < 0.38) {
      // Clean approve band (0–25)
      avsMatch = rand() < 0.25 ? 'partial' : 'full';
      shipBillMismatch = rand() < 0.25;
      if (shipBillMismatch && giftOrder) accountAgeDays = 150 + Math.round(rand() * 300);
    } else if (bucketRoll < 0.72) {
      // Mid-band (30–75): mix of auto-decided small orders (VOI <= 6) and resolved reviews
      avsMatch = rand() < 0.45 ? 'partial' : 'none';
      shipBillMismatch = rand() < 0.65;
      accountAgeDays = rand() < 0.3 ? 0 : 10 + Math.round(rand() * 120);
      ordersLast24h = rand() < 0.35 ? 3 + Math.floor(rand() * 2) : 1;
      cardCountry = inLastHour && rand() < 0.55 ? countries[1 + Math.floor(rand() * 4)] : 'US';
      // Keep ~half small-value so VOI <= 6 auto-decides cleanly
      amount = rand() < 0.5 ? 28 + Math.round(rand() * 32) : 180 + Math.round(rand() * 320);
    } else {
      // High-risk / decline band (75–100)
      avsMatch = 'none';
      shipBillMismatch = true;
      accountAgeDays = rand() < 0.65 ? 0 : 5 + Math.round(rand() * 40);
      ordersLast24h = inLastHour ? 6 + Math.floor(rand() * 4) : 3 + Math.floor(rand() * 4);
      giftOrder = false;
      cardCountry = countries[1 + Math.floor(rand() * 4)];
      amount = 340 + Math.round(rand() * 640);
    }

    const margin = Math.round(amount * (0.28 + rand() * 0.14));
    const waveInMins = minsAgo > 120 ? -Math.round(minsAgo - 90) : 35 + Math.round(rand() * 95);

    blueprints.push({
      orderNo: nextOrderNo(),
      minsAgo,
      amount,
      margin,
      categoryMedian,
      country: 'US',
      cardCountry,
      shipBillMismatch,
      avsMatch,
      accountAgeDays,
      ordersLast24h,
      giftOrder,
      waveInMins,
    });
  }

  // Persist all 120 orders with exact computed scores & breakdowns
  const orderRepo = store.repo('ShopOrder');
  const createdOrders = [];
  for (const bp of blueprints) {
    const scored = scoreOrder(bp, rules);
    const outcome = initialOrderOutcome({
      score: scored.score,
      amount: bp.amount,
      margin: bp.margin,
    });
    // Ensure non-forced orders that land in review are resolved (approved/declined) so the seeded queue stays at exact 14 human review + 2 escalated
    let status: OrderStatus = bp.forceStatus ?? outcome.status;
    let reviewerSub = bp.reviewerSub ?? null;
    let reviewerName = bp.reviewerName ?? null;
    let reasonCode = bp.reasonCode ?? null;
    if (!bp.forceStatus && status === 'scored') {
      status = outcome.voi.autoDecision;
      reviewerSub = lead.sub;
      reviewerName = lead.displayName;
      reasonCode = status === 'approved' ? 'verified_contact' : 'address_risk';
    }
    const decided = status === 'approved' || status === 'declined';
    const created = await orderRepo.create({
      orderNo: bp.orderNo,
      placedAt: addMinutes(ctx.now, -bp.minsAgo),
      amount: bp.amount,
      margin: bp.margin,
      categoryMedian: bp.categoryMedian,
      country: bp.country,
      cardCountry: bp.cardCountry,
      shipBillMismatch: bp.shipBillMismatch,
      avsMatch: bp.avsMatch,
      accountAgeDays: bp.accountAgeDays,
      ordersLast24h: bp.ordersLast24h,
      giftOrder: bp.giftOrder,
      score: scored.score,
      signals: scored.signalsText,
      band: outcome.band,
      status,
      pickWaveAt: addMinutes(ctx.now, bp.waveInMins),
      buyerSub: bp.buyerSub ?? null,
      reviewerSub,
      reviewerName,
      decidedAt: decided ? addMinutes(ctx.now, -Math.max(1, bp.minsAgo - 6)) : null,
      reasonCode,
    });
    createdOrders.push(created);
  }

  // 3. Seed 6 Chargebacks (2 on approved orders, 4 on historical prior-week orders)
  const cbRepo = store.repo('Chargeback');
  const chargebacks = [
    { orderNo: approvedCbOrder1, amount: 340, fee: CHARGEBACK_FEE, minsAgo: 35, reasonCode: '10.4-CNP' },
    { orderNo: approvedCbOrder2, amount: 615, fee: CHARGEBACK_FEE, minsAgo: 78, reasonCode: '4837-NOAUTH' },
    { orderNo: 'CM-0842', amount: 289, fee: CHARGEBACK_FEE, minsAgo: 145, reasonCode: '10.4-CNP' },
    { orderNo: 'CM-0791', amount: 475, fee: CHARGEBACK_FEE, minsAgo: 220, reasonCode: '4863-NOTREC' },
    { orderNo: 'CM-0714', amount: 192, fee: CHARGEBACK_FEE, minsAgo: 295, reasonCode: '13.1-MDSE' },
    { orderNo: 'CM-0688', amount: 810, fee: CHARGEBACK_FEE, minsAgo: 340, reasonCode: '10.4-CNP' },
  ];
  for (const cb of chargebacks) {
    await cbRepo.create({
      orderNo: cb.orderNo,
      amount: cb.amount,
      fee: cb.fee,
      receivedAt: addMinutes(ctx.now, -cb.minsAgo),
      reasonCode: cb.reasonCode,
    });
  }
}
