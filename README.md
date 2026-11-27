# Galton Gate

Every Cyber Monday order carries a transparent fraud score built from nine named signals, an expected-value rule decides which orders are worth a human minute, and the review queue is ordered by how close each order is to missing its pick wave.

![Screenshot](apps/galton-gate/docs/screenshot.png)


## This repository

```text
apps/galton-gate/   the app: React + Vite frontend, Rayfin data model (rayfin/), tests, demo walkthrough
shared/         shared package (@x10/shared): data store, sign-in runtime, UI kit, charts
tools/          deploy, seed, SQL and secrets-check scripts
```

Quick start (no Fabric tenant needed, runs in demo mode with sample data):

```bash
npm install
npm run dev
```

## The problem & standard

Fraud rules tuned for an ordinary Tuesday falsely decline legitimate holiday gift orders on Cyber Monday (shipping different from billing, higher order value, new recipient address) while flooding the manual review queue before the 15:00 pick wave departs. Card-not-present dispute ratios are tracked under network programmes such as Visa VAMP and Mastercard ECP; Galton Gate gives reviewers and Fraud leads an auditable decision workflow with deterministic signal scoring, expected-value triage, and separation of duties.

## What it looks like

The home centrepiece is a brass-and-slate **Galton board** rendered on Canvas (with a full SVG fallback under `?nowebgl` and a zero-motion layout under `prefers-reduced-motion`). Nine labelled pegs glow in proportion to last-hour firing volume, orders settle into 21 five-point bins sized by order value, and two draggable brass gates preview new approve/decline thresholds in real time.

- **Lenses (1–5):** Score, Value at risk, Signals firing, Slack to wave, Reviewer.
- **View as (V):** Fraud lead or Reviewer.
- **Tools:** Drop zone (live board), Review bench (signal breakdown, VOI, independence & cutoff guards), Gate keeper (threshold tester), Pegboard (rule weights), Ledger (immutable chargebacks), About.
- **Fallbacks:** Accessible Queue list (`L`), `?nowebgl` SVG board, reduced-motion placement.

## Prerequisites

- Microsoft Fabric Apps workload enabled on a Fabric capacity workspace
- Workspace Edit permission
- Node.js 20+ (24 recommended)

## Run locally

From the repository root:

```bash
npm install
npm run dev -w @x10/galton-gate        # demo mode (port 5235) with deterministic seed & persona switcher
npm run dev:fabric -w @x10/galton-gate # live Fabric Rayfin local dev
```

## Deploy

From `apps/galton-gate`:

```bash
npx rayfin up --workspace-id <workspace-id>
```

## Seed

```bash
npm run seed:fabric -w @x10/galton-gate -- --admin-email you@org.com
```

Assign the Fraud lead role by setting `isAdmin = true` on the lead's `Person` record.

## How it works

### Entities

| Entity | Purpose | Row security |
| --- | --- | --- |
| `ShopOrder` | Scored order, signals, band, status, pick wave, reviewer | Authenticated read & create; update `claims.sub.eq(item.reviewerSub)` once claimed (immutable order/amount/buyerSub) |
| `RiskRule` | Named scoring peg (−30 to +60 pts, enabled) | Authenticated read; Fraud lead writes enforced in domain |
| `Chargeback` | Append-only network dispute feed | Authenticated read & create; no update or delete |

### Rules (`src/domain/config.ts` & `src/domain/rules.ts`)

1. **Score:** `clamp(Σ fired enabled peg points, 0, 100)` across 9 signals (AVS none +25, AVS partial +10, ship ≠ bill +15, known gift buyer >90d −10, velocity 3–5 +20, velocity 6+ +35, new account <1d +15, >3× category median +10, cross-border +20).
2. **Bands:** `< 30` approve, `≥ 85` decline, otherwise review.
3. **Value of information:** `p(s) = 1/(1 + e^(-0.08*(s-70)))`; `VOI = min((1-p)*margin, p*(amount + 25))`. Review-band orders enter human review only when `VOI > $6.00`; otherwise auto-decided on `expectedGain - expectedLoss`.
4. **Pick-wave cutoff:** Unresolved orders within `15 min` of `pickWaveAt` are held to the next wave (+2h) and never auto-approved.
5. **Independence & escalation:** Reviewers cannot decide orders where `buyerSub === reviewerSub`. Non-lead approvals with `score >= 70` & `amount >= $1500` or declines `> $2000` escalate to Fraud lead.

## Known limits

- Initial claiming of an unassigned `ShopOrder`, Fraud lead overrides on escalated orders, and `RiskRule` edits are enforced in `src/domain/store.ts`; in a hardened production deployment, move claiming and lead-only mutations behind server-side Rayfin Functions (UDFs).
- Threshold gate confirmations persist in `AppMarker` (`galton-gate:thresholds:v1`).

## Later

- Bulk CSV order ingestion and webhook integration with payment gateways.
- Automated chargeback-to-peg weight recalibration suggestions.

## Gallery

**Title:** `12 Days of Fabric Apps: Day 1.3 – Galton Gate`

**Blurb:** Built for AI at Work, Galton Gate brings calm precision to Cyber Monday order fraud review. Instead of opaque decline rules that block legitimate holiday gifts and choke the manual queue before the 15:00 pick wave, every order drops through nine transparent signal pegs into twenty-one score bins. Expected-value triage routes only orders worth a human minute, pick-wave slack orders the bench, independence rules block self-approvals, and draggable brass gates let Fraud leads test thresholds before committing.

**Tags:** `Partner | 12 Days of Fabric Apps`

## License

MIT. See [LICENSE](LICENSE).
