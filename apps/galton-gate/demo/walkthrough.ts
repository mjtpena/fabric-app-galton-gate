import type { DemoScript } from '@x10/shared/demo';

const LEAD = 'demo-lead-nina';
const DEVON = 'demo-reviewer-devon';

export const script: DemoScript = {
  title: 'Galton Gate: transparent Cyber Monday fraud triage with expected-value routing and pick-wave priority',
  persona: LEAD,
  scenes: [
    {
      id: 'hook',
      say: [
        'On Cyber Monday, fraud rules tuned for an ordinary Tuesday decline legitimate holiday gifts while the manual queue backs up past the 15:00 pick wave.',
        'Galton Gate turns the review queue into a live brass pegboard where every order falls through nine named signals into twenty-one score bins.',
      ],
      async run(h) {
        await h.goto('/', LEAD);
        await h.pause(3500);
      },
    },
    {
      id: 'lenses',
      say: [
        'Each peg glows in proportion to how often it fired in the last hour, and switching to the Slack to wave lens highlights orders at risk of missing dispatch.',
        'Ball size scales with order value so high-dollar exposure stands out immediately.',
      ],
      async run(h) {
        await h.click(h.page.getByRole('radiogroup', { name: 'Lens' }).getByRole('radio', { name: /Slack/ }));
        await h.pause(3000);
      },
    },
    {
      id: 'today',
      say: [
        'The Today panel ranks what needs attention right now: orders under thirty minutes of slack, lead escalations, spiking pegs, and gift-pattern declines.',
        'Selecting the tightest wave item highlights the order and illuminates its exact bounce path through the pegs.',
      ],
      async run(h) {
        await h.click(h.page.getByRole('button', { name: /Orders under 30m pick-wave slack/ }));
        await h.pause(3000);
      },
    },
    {
      id: 'view-as',
      say: [
        'Switching View as to Reviewer steps back already-decided orders so the queue focuses purely on unresolved decisions.',
      ],
      async run(h) {
        await h.click(h.page.getByRole('radiogroup', { name: 'View as' }).getByRole('radio', { name: 'Reviewer' }));
        await h.pause(2500);
      },
    },
    {
      id: 'bench',
      say: [
        'On the Review bench, CM-1001 shows its exact point breakdown, its value of information against the six-dollar review cost, and a pack-cutoff hold warning.',
        'Because only eleven minutes remain before the wave departs, Galton Gate holds it to the next wave rather than ever auto-approving.',
      ],
      async run(h) {
        await h.goto('/bench', LEAD);
        await h.spotlight(h.page.getByTestId('wave-hold-callout'), 3000);
      },
    },
    {
      id: 'independence',
      say: [
        'Reviewers cannot decide their own staff purchases: when Devon opens order CM-1004, the independence rule blocks the decision controls.',
      ],
      async run(h) {
        await h.goto('/bench', DEVON);
        await h.click(h.page.getByText('CM-1004'));
        await h.spotlight(h.page.getByTestId('self-order-guard'), 3000);
      },
    },
    {
      id: 'gate-keeper',
      say: [
        'In Gate keeper, the Fraud lead can slide the decline gate from eighty-five down to seventy to preview the impact on declines, expected loss, and gift orders.',
        'Nothing is saved until the lead explicitly confirms the new gates.',
      ],
      async run(h) {
        await h.goto('/gates', LEAD);
        await h.page.getByTestId('gate-decline-slider').fill('70');
        await h.pause(2500);
        await h.click(h.page.getByTestId('confirm-gates-btn'));
        await h.pause(2500);
      },
    },
    {
      id: 'close',
      say: [
        'Galton Gate: transparent signal scores, expected-value triage, and zero missed pick waves.',
      ],
      async run(h) {
        await h.goto('/', LEAD);
        await h.pause(3500);
      },
    },
  ],
};
