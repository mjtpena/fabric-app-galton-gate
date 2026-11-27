import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Clock, Plus, ShieldAlert, ShieldCheck, ShieldX, UserCheck } from 'lucide-react';

import { useAsync, usePolling } from '@x10/shared/lib';
import { useApp } from '@x10/shared/runtime';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  DataState,
  Dialog,
  EmptyState,
  Field,
  FilterSelect,
  InlineError,
  Input,
  List,
  PageHeader,
  Select,
  Stat,
  StatStrip,
  Table,
  TableWrap,
  Td,
  Th,
  Toast,
  Tr,
} from '@x10/shared/ui';

import {
  PACK_CUTOFF_MIN,
  REASON_CODES,
  REASON_LABELS,
  REVIEW_COST,
  URGENT_SLACK_MIN,
} from '../domain/config';
import {
  checkPickWaveHold,
  evaluateReviewValue,
  isUnresolved,
  scoreOrder,
  scoreToBin,
  sortQueueBySlack,
} from '../domain/rules';
import {
  claimOrder,
  decideOrder,
  holdOrderToNextWave,
  ingestOrder,
  loadBoardSnapshot,
} from '../domain/store';
import type { AvsMatch, ReasonCode, Schema } from '../model';

export function ReviewBenchPage() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const { store, me, isAdmin } = useApp<Schema>();
  const actor = useMemo(
    () => ({ sub: me.sub, displayName: me.displayName, isAdmin }),
    [me.sub, me.displayName, isAdmin],
  );

  const load = useCallback(() => loadBoardSnapshot(store), [store]);
  const state = useAsync(load, [load]);
  usePolling(() => void state.reload(), 5000);

  const [statusFilter, setStatusFilter] = useState<'queue' | 'all' | 'escalated' | 'decided'>('queue');
  const [reasonCode, setReasonCode] = useState<ReasonCode>('legit_gift');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone?: 'ok' | 'bad' } | null>(null);

  // Score new order modal
  const [showNew, setShowNew] = useState(false);
  const [newOrderNo, setNewOrderNo] = useState('CM-2099');
  const [newAmount, setNewAmount] = useState('32');
  const [newMargin, setNewMargin] = useState('10');
  const [newMedian, setNewMedian] = useState('100');
  const [newAvs, setNewAvs] = useState<AvsMatch>('none');
  const [newCardCountry, setNewCardCountry] = useState('US');
  const [newShipBill, setNewShipBill] = useState(true);
  const [newGift, setNewGift] = useState(false);
  const [newAcctAge, setNewAcctAge] = useState('14');
  const [newVel, setNewVel] = useState('1');
  const [newError, setNewError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const now = useMemo(() => new Date(), [state.data]);
  const orders = state.data?.orders ?? [];
  const rules = state.data?.rules ?? [];

  const filteredQueue = useMemo(() => {
    const sorted = sortQueueBySlack(orders, now);
    if (statusFilter === 'queue') return sorted.filter((o) => isUnresolved(o.status));
    if (statusFilter === 'escalated') return sorted.filter((o) => o.status === 'escalated');
    if (statusFilter === 'decided') return sorted.filter((o) => !isUnresolved(o.status));
    return sorted;
  }, [orders, statusFilter, now]);

  const activeOrder = useMemo(() => {
    if (orderId) return orders.find((o) => o.id === orderId) ?? filteredQueue[0] ?? null;
    return filteredQueue[0] ?? orders[0] ?? null;
  }, [orderId, orders, filteredQueue]);

  const breakdown = useMemo(() => {
    if (!activeOrder) return null;
    return scoreOrder(activeOrder, rules);
  }, [activeOrder, rules]);

  const voi = useMemo(() => (activeOrder ? evaluateReviewValue(activeOrder) : null), [activeOrder]);
  const holdInfo = useMemo(
    () => (activeOrder ? checkPickWaveHold(activeOrder, now) : null),
    [activeOrder, now],
  );
  const isSelfOrder = Boolean(activeOrder?.buyerSub && activeOrder.buyerSub === me.sub);
  const isEscalatedBlocked = activeOrder?.status === 'escalated' && !isAdmin;
  const isDecided = activeOrder?.status === 'approved' || activeOrder?.status === 'declined';

  const handleClaim = async () => {
    if (!activeOrder) return;
    setBusy(true);
    setActionError(null);
    try {
      await claimOrder(store, activeOrder.id, actor);
      await state.reload();
      setToast({ message: `Claimed ${activeOrder.orderNo} for review.`, tone: 'ok' });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to claim order.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecide = async (decision: 'approved' | 'declined') => {
    if (!activeOrder) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await decideOrder(store, activeOrder.id, actor, decision, reasonCode);
      await state.reload();
      if (res.escalated) {
        setToast({
          message: res.escalationReason ?? `Escalated ${activeOrder.orderNo} to Fraud lead.`,
          tone: 'ok',
        });
      } else {
        setToast({
          message: `Order ${activeOrder.orderNo} ${decision} (${REASON_LABELS[reasonCode]}).`,
          tone: 'ok',
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save decision.');
    } finally {
      setBusy(false);
    }
  };

  const handleHoldNextWave = async () => {
    if (!activeOrder) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await holdOrderToNextWave(store, activeOrder.id);
      await state.reload();
      setToast({
        message: res.held
          ? `Held ${activeOrder.orderNo} to next pick wave (+2h); not auto-approved.`
          : 'Order still has more than 15 minutes of slack.',
        tone: 'ok',
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to hold order.');
    } finally {
      setBusy(false);
    }
  };

  const handleIngest = async () => {
    setCreating(true);
    setNewError(null);
    try {
      const created = await ingestOrder(store, {
        orderNo: newOrderNo,
        amount: Number(newAmount),
        margin: Number(newMargin),
        categoryMedian: Number(newMedian),
        country: 'US',
        cardCountry: newCardCountry.toUpperCase() || 'US',
        shipBillMismatch: newShipBill,
        avsMatch: newAvs,
        accountAgeDays: Number(newAcctAge),
        ordersLast24h: Number(newVel),
        giftOrder: newGift,
        pickWaveAt: new Date(Date.now() + 45 * 60_000).toISOString(),
      });
      await state.reload();
      setShowNew(false);
      setStatusFilter('all');
      navigate(`/bench/${created.id}`);
      const autoMsg =
        created.status === 'scored'
          ? `Queued ${created.orderNo} (score ${created.score}) for human review.`
          : `Auto-${created.status} ${created.orderNo} (score ${created.score}, band ${created.band}).`;
      setToast({ message: autoMsg, tone: 'ok' });
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'Failed to score order.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 py-6">
      <PageHeader
        title="Review bench"
        subtitle="Inspect signal breakdowns, expected value of review, and pick-wave slack before deciding."
        actions={
          <div className="flex items-center gap-2">
            <FilterSelect
              label="Queue"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as typeof statusFilter)}
              options={[
                { value: 'queue', label: 'Open queue' },
                { value: 'escalated', label: 'Escalated' },
                { value: 'decided', label: 'Decided' },
                { value: 'all', label: 'All orders' },
              ]}
            />
            <Button
              variant="primary"
              icon={<Plus size={15} />}
              onClick={() => setShowNew(true)}
            >
              Score order
            </Button>
          </div>
        }
      />

      <DataState state={state} isEmpty={(d) => d.orders.length === 0}>
        {() => (
        <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
          {/* Queue list */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1 text-xs font-medium text-muted">
              <span>Ordered by pick-wave slack</span>
              <span className="font-mono">{filteredQueue.length}</span>
            </div>
            {filteredQueue.length === 0 ? (
              <EmptyState title="No orders in this filter" compact bordered>
                Switch the queue filter or score a new order.
              </EmptyState>
            ) : (
              <List label="Review queue" className="max-h-[680px] overflow-y-auto">
                {filteredQueue.map((o) => {
                  const hold = checkPickWaveHold(o, now);
                  const open = isUnresolved(o.status);
                  const active = activeOrder?.id === o.id;
                  return (
                    <li
                      key={o.id}
                      className={`cursor-pointer px-3.5 py-2.5 transition-colors ${
                        active ? 'bg-accent-3/60' : 'hover:bg-surface-2'
                      }`}
                      onClick={() => navigate(`/bench/${o.id}`)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-ui font-semibold text-fg">{o.orderNo}</span>
                        <Badge
                          tone={
                            o.status === 'escalated'
                              ? 'warn'
                              : o.status === 'declined'
                                ? 'bad'
                                : o.status === 'approved'
                                  ? 'ok'
                                  : 'info'
                          }
                        >
                          {o.status.replace('_', ' ')}
                        </Badge>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs text-muted">
                        <span className="font-mono">
                          Score {o.score} · ${o.amount.toFixed(0)}
                        </span>
                        {open && (
                          <span
                            className={
                              hold.held
                                ? 'font-mono font-semibold text-bad-text'
                                : hold.slackMin <= URGENT_SLACK_MIN
                                  ? 'font-mono text-warn-text'
                                  : 'font-mono'
                            }
                          >
                            {hold.held ? `${Math.max(0, Math.round(hold.slackMin))}m · HOLD` : `${Math.round(hold.slackMin)}m`}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </List>
            )}
          </div>

          {/* Focused order bench */}
          {activeOrder && breakdown && voi && holdInfo ? (
            <div className="space-y-4">
              <Card className="space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="font-mono text-xl font-semibold text-fg" data-testid="bench-order-no">
                        {activeOrder.orderNo}
                      </h2>
                      <Badge
                        tone={
                          activeOrder.band === 'decline'
                            ? 'bad'
                            : activeOrder.band === 'review'
                              ? 'warn'
                              : 'info'
                        }
                      >
                        {activeOrder.band} band
                      </Badge>
                      <span data-testid="bench-status">
                        <Badge
                          tone={
                            activeOrder.status === 'approved'
                              ? 'ok'
                              : activeOrder.status === 'declined'
                                ? 'bad'
                                : activeOrder.status === 'escalated'
                                  ? 'warn'
                                  : 'info'
                          }
                        >
                          {activeOrder.status.replace('_', ' ')}
                        </Badge>
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Bin #{scoreToBin(activeOrder.score)} · Ship {activeOrder.country} / Card{' '}
                      {activeOrder.cardCountry} · Account {activeOrder.accountAgeDays}d ·{' '}
                      {activeOrder.ordersLast24h} orders / 24h
                      {activeOrder.giftOrder ? ' · Gift order' : ''}
                    </p>
                  </div>

                  {!isDecided && !isSelfOrder && !isEscalatedBlocked && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<UserCheck size={14} />}
                      busy={busy}
                      onClick={() => void handleClaim()}
                    >
                      {activeOrder.reviewerSub === me.sub ? 'Claimed by you' : 'Claim order'}
                    </Button>
                  )}
                </div>

                <StatStrip>
                  <Stat
                    label="Risk score"
                    value={String(breakdown.score)}
                    hint={`Bin #${scoreToBin(breakdown.score)} of 20`}
                    tone={breakdown.score >= 85 ? 'bad' : breakdown.score >= 30 ? 'warn' : 'ok'}
                  />
                  <Stat
                    label="Order / Margin"
                    value={`$${activeOrder.amount.toFixed(0)}`}
                    hint={`Margin $${activeOrder.margin.toFixed(0)}`}
                  />
                  <Stat
                    label="Value of info"
                    value={`$${voi.valueOfInfo.toFixed(2)}`}
                    hint={voi.worthHumanReview ? `Exceeds $${REVIEW_COST} review cost` : `Under $${REVIEW_COST} — auto-decidable`}
                    tone={voi.worthHumanReview ? 'brand' : 'neutral'}
                  />
                  <Stat
                    label="Wave slack"
                    value={
                      isUnresolved(activeOrder.status)
                        ? `${Math.round(holdInfo.slackMin)}m`
                        : 'Done'
                    }
                    hint={
                      holdInfo.held
                        ? `≤ ${PACK_CUTOFF_MIN}m cutoff — hold to next wave`
                        : `Cutoff ${PACK_CUTOFF_MIN}m before wave`
                    }
                    tone={holdInfo.held ? 'bad' : holdInfo.slackMin <= URGENT_SLACK_MIN ? 'warn' : 'neutral'}
                  />
                </StatStrip>

                {/* Rule 4 pick-wave cutoff callout */}
                {holdInfo.held && (
                  <div data-testid="wave-hold-callout">
                    <Callout
                      tone="bad"
                      title="Held to next pick wave — never auto-approved"
                      icon={<Clock size={16} />}
                      action={
                        <Button size="sm" variant="secondary" busy={busy} onClick={() => void handleHoldNextWave()}>
                          Move to next wave (+2h)
                        </Button>
                      }
                    >
                      Only {Math.max(0, Math.round(holdInfo.slackMin))} minutes remain before this pick wave departs
                      (cutoff is {PACK_CUTOFF_MIN} minutes). Unresolved orders cannot be auto-approved.
                    </Callout>
                  </div>
                )}

                {/* Rule 5 independence guard */}
                {isSelfOrder && (
                  <div data-testid="self-order-guard">
                    <Callout
                      tone="warn"
                      title="Independence rule: cannot decide your own order"
                      icon={<ShieldAlert size={16} />}
                    >
                      You placed order {activeOrder.orderNo}. Another reviewer or Fraud lead must claim and decide it.
                    </Callout>
                  </div>
                )}

                {isEscalatedBlocked && (
                  <Callout tone="warn" title="Escalated to Fraud lead" icon={<ShieldAlert size={16} />}>
                    This high-value order is escalated. Switch to Fraud lead to finalize the decision.
                  </Callout>
                )}

                {/* Rule 1 transparent signal breakdown */}
                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    Signal breakdown (Rule 1)
                  </h3>
                  <TableWrap label="Fired risk signals">
                    <Table density="compact">
                      <thead>
                        <tr>
                          <Th>Peg code</Th>
                          <Th>Signal</Th>
                          <Th numeric>Points</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {breakdown.breakdown.length === 0 ? (
                          <Tr>
                            <Td colSpan={3} muted>
                              No risk signals fired (score 0).
                            </Td>
                          </Tr>
                        ) : (
                          breakdown.breakdown.map((hit) => (
                            <Tr key={hit.code} data-testid={`signal-row-${hit.code}`}>
                              <Td className="font-mono text-xs">{hit.code}</Td>
                              <Td>{hit.label}</Td>
                              <Td numeric>
                                <span
                                  className={
                                    hit.points < 0
                                      ? 'font-semibold text-ok-text'
                                      : 'font-semibold text-bad-text'
                                  }
                                >
                                  {hit.points > 0 ? `+${hit.points}` : hit.points}
                                </span>
                              </Td>
                            </Tr>
                          ))
                        )}
                      </tbody>
                    </Table>
                  </TableWrap>
                </div>

                {/* Rule 3 expected-value summary */}
                <div className="grid gap-3 rounded-lg border border-line bg-surface-sunken p-3.5 text-xs sm:grid-cols-3">
                  <div>
                    <div className="text-muted">Fraud probability p(score)</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-fg">
                      {(voi.fraudProb * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">Expected loss (if approved)</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-fg">
                      ${voi.expectedLoss.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">Expected gain (if approved)</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-fg">
                      ${voi.expectedGain.toFixed(2)}
                    </div>
                  </div>
                </div>

                {/* Decision controls */}
                {!isDecided && (
                  <div className="space-y-3 border-t border-line pt-4">
                    {actionError && <InlineError error={actionError} />}
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="min-w-[220px] flex-1">
                        <Field label="Reason code" htmlFor="reason-code">
                          <Select
                            id="reason-code"
                            value={reasonCode}
                            disabled={isSelfOrder || isEscalatedBlocked}
                            onChange={(e) => setReasonCode(e.target.value as ReasonCode)}
                          >
                            {REASON_CODES.map((c) => (
                              <option key={c} value={c}>
                                {REASON_LABELS[c]}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="primary"
                          icon={<ShieldCheck size={15} />}
                          busy={busy}
                          disabled={isSelfOrder || isEscalatedBlocked}
                          data-testid="bench-approve"
                          onClick={() => void handleDecide('approved')}
                        >
                          Approve
                        </Button>
                        <Button
                          variant="danger"
                          icon={<ShieldX size={15} />}
                          busy={busy}
                          disabled={isSelfOrder || isEscalatedBlocked}
                          data-testid="bench-decline"
                          onClick={() => void handleDecide('declined')}
                        >
                          Decline
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {isDecided && (
                  <div className="border-t border-line pt-3 text-xs text-muted">
                    Decided as <strong className="text-fg">{activeOrder.status}</strong>
                    {activeOrder.reviewerName ? ` by ${activeOrder.reviewerName}` : ' automatically'}
                    {activeOrder.reasonCode ? ` · ${REASON_LABELS[activeOrder.reasonCode]}` : ''}.
                  </div>
                )}
              </Card>
            </div>
          ) : (
            <EmptyState title="Select an order" bordered>
              Choose an order from the queue to inspect its signals and decide.
            </EmptyState>
          )}
        </div>
        )}
      </DataState>

      {/* Score new order dialog */}
      <Dialog
        open={showNew}
        onClose={() => setShowNew(false)}
        title="Score new order"
        description="Scores the order against live pegs and applies the expected-value triage rule."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setShowNew(false)}>
              Cancel
            </Button>
            <Button variant="primary" busy={creating} onClick={() => void handleIngest()}>
              Score & route
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {newError && <InlineError error={newError} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Order number" htmlFor="new-order-no" required>
              <Input id="new-order-no" value={newOrderNo} onChange={(e) => setNewOrderNo(e.target.value)} />
            </Field>
            <Field label="AVS match" htmlFor="new-avs">
              <Select id="new-avs" value={newAvs} onChange={(e) => setNewAvs(e.target.value as AvsMatch)}>
                <option value="full">Full match</option>
                <option value="partial">Partial match (+10)</option>
                <option value="none">No match (+25)</option>
              </Select>
            </Field>
            <Field label="Amount ($)" htmlFor="new-amount" required>
              <Input id="new-amount" type="number" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} />
            </Field>
            <Field label="Margin ($)" htmlFor="new-margin" required>
              <Input id="new-margin" type="number" value={newMargin} onChange={(e) => setNewMargin(e.target.value)} />
            </Field>
            <Field label="Category median ($)" htmlFor="new-median">
              <Input id="new-median" type="number" value={newMedian} onChange={(e) => setNewMedian(e.target.value)} />
            </Field>
            <Field label="Card country (ISO-2)" htmlFor="new-card-country">
              <Input
                id="new-card-country"
                maxLength={2}
                value={newCardCountry}
                onChange={(e) => setNewCardCountry(e.target.value)}
              />
            </Field>
            <Field label="Account age (days)" htmlFor="new-acct-age">
              <Input id="new-acct-age" type="number" value={newAcctAge} onChange={(e) => setNewAcctAge(e.target.value)} />
            </Field>
            <Field label="Orders in last 24h" htmlFor="new-vel">
              <Input id="new-vel" type="number" value={newVel} onChange={(e) => setNewVel(e.target.value)} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-4 pt-1">
            <Checkbox label="Ship ≠ bill address" checked={newShipBill} onChange={setNewShipBill} />
            <Checkbox label="Gift order" checked={newGift} onChange={setNewGift} />
          </div>
        </div>
      </Dialog>

      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}
