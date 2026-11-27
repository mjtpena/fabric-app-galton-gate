import { PageHeader, Section, Stat, StatStrip, Table, TableWrap, Td, Th, Tr } from '@x10/shared/ui';

import {
  APPROVE_BELOW,
  CHARGEBACK_FEE,
  DECLINE_FROM,
  ESCALATE_DECLINE_AMOUNT,
  PACK_CUTOFF_MIN,
  REVIEW_COST,
  SECOND_REVIEW_AMOUNT,
} from '../domain/config';

export function AboutPage() {
  return (
    <div className="mx-auto max-w-[960px] space-y-6 py-6">
      <PageHeader
        title="About Galton Gate"
        subtitle="Transparent checkout fraud triage built for peak Cyber Monday pick-wave deadlines."
      />

      <Section title="The problem and approach">
        <p className="text-sm leading-relaxed text-fg">
          Fraud rules tuned for an ordinary Tuesday falsely decline legitimate holiday gift orders on Cyber Monday
          (new shipping address, higher ticket, shipping different from billing) while flooding the manual review
          queue before the 15:00 pick wave departs. Galton Gate scores every order from nine named signals, applies
          an expected-value rule so reviewers only spend minutes where the value of information exceeds the cost of
          review, and orders the queue by slack to the next pick wave.
        </p>
      </Section>

      <Section title="Thresholds and business rules (config.ts)">
        <StatStrip>
          <Stat label="Approve below" value={String(APPROVE_BELOW)} hint="Auto-approve band" />
          <Stat label="Decline from" value={String(DECLINE_FROM)} hint="Auto-decline band" />
          <Stat label="Review cost" value={`$${REVIEW_COST}`} hint="VOI floor for human queue" />
          <Stat label="Pack cutoff" value={`${PACK_CUTOFF_MIN} min`} hint="Hold to next wave" />
        </StatStrip>

        <div className="mt-4">
          <TableWrap label="Rule parameters">
            <Table density="compact">
              <thead>
                <tr>
                  <Th>Rule</Th>
                  <Th>Formula / threshold</Th>
                </tr>
              </thead>
              <tbody>
                <Tr>
                  <Td className="font-medium">1. Score</Td>
                  <Td>clamp(Σ fired enabled peg points, 0, 100); 21 five-point bins.</Td>
                </Tr>
                <Tr>
                  <Td className="font-medium">2. Bands</Td>
                  <Td>
                    &lt; {APPROVE_BELOW} approve, ≥ {DECLINE_FROM} decline, otherwise review.
                  </Td>
                </Tr>
                <Tr>
                  <Td className="font-medium">3. Value of information</Td>
                  <Td>
                    p(s) = 1 / (1 + e^(−0.08 × (s − 70))); VOI = min((1−p)×margin, p×(amount + ${CHARGEBACK_FEE})).
                    Human queue only when VOI &gt; ${REVIEW_COST}.
                  </Td>
                </Tr>
                <Tr>
                  <Td className="font-medium">4. Pick-wave cutoff</Td>
                  <Td>
                    Unresolved orders within {PACK_CUTOFF_MIN} minutes of pickWaveAt are held to the next wave and
                    never auto-approved.
                  </Td>
                </Tr>
                <Tr>
                  <Td className="font-medium">5. Independence & escalation</Td>
                  <Td>
                    Reviewers cannot decide their own staff purchases. Approving score ≥ 70 with amount ≥ $
                    {SECOND_REVIEW_AMOUNT} or declining &gt; ${ESCALATE_DECLINE_AMOUNT} escalates to Fraud lead.
                  </Td>
                </Tr>
              </tbody>
            </Table>
          </TableWrap>
        </div>
      </Section>

      <Section title="Payment-network monitoring context">
        <p className="text-sm leading-relaxed text-muted">
          Card-not-present dispute ratios are monitored under programmes such as Visa Acquirer Monitoring Program
          (VAMP) and Mastercard Excessive Chargeback Program (ECP), where sustained fraud/dispute ratios near 0.9%–1.5%
          trigger remediation fees. Galton Gate supports operational review and auditability; it is not legal,
          compliance, or payment-network advice.
        </p>
      </Section>
    </div>
  );
}
