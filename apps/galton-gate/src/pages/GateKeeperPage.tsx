import { useCallback, useMemo, useState } from 'react';
import { RotateCcw, ShieldCheck } from 'lucide-react';

import { SimpleBarChart } from '@x10/shared/charts';
import { useAsync } from '@x10/shared/lib';
import { useApp } from '@x10/shared/runtime';
import {
  Button,
  Callout,
  Card,
  DataState,
  Field,
  PageHeader,
  Stat,
  StatStrip,
  Toast,
} from '@x10/shared/ui';

import { BIN_COUNT, BIN_WIDTH } from '../domain/config';
import { scoreToBin, simulateGates } from '../domain/rules';
import { loadBoardSnapshot, saveThresholds } from '../domain/store';
import type { Schema } from '../model';

export function GateKeeperPage() {
  const { store, me, isAdmin } = useApp<Schema>();
  const actor = useMemo(
    () => ({ sub: me.sub, displayName: me.displayName, isAdmin }),
    [me.sub, me.displayName, isAdmin],
  );
  const load = useCallback(() => loadBoardSnapshot(store), [store]);
  const state = useAsync(load, [load]);

  const saved = state.data?.thresholds ?? { approveBelow: 30, declineFrom: 85 };
  const [draftApprove, setDraftApprove] = useState<number | null>(null);
  const [draftDecline, setDraftDecline] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone?: 'ok' | 'bad' } | null>(null);

  const approveBelow = draftApprove ?? saved.approveBelow;
  const declineFrom = draftDecline ?? saved.declineFrom;
  const dirty = approveBelow !== saved.approveBelow || declineFrom !== saved.declineFrom;

  const orders = state.data?.orders ?? [];
  const currentSim = useMemo(
    () => simulateGates(orders, saved.approveBelow, saved.declineFrom),
    [orders, saved],
  );
  const previewSim = useMemo(
    () => simulateGates(orders, approveBelow, declineFrom),
    [orders, approveBelow, declineFrom],
  );

  const binData = useMemo(() => {
    const counts = Array.from({ length: BIN_COUNT }, () => 0);
    for (const o of orders) counts[scoreToBin(o.score)]++;
    return counts.map((count, bin) => ({
      bin: `${bin * BIN_WIDTH}`,
      orders: count,
    }));
  }, [orders]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveThresholds(store, actor, { approveBelow, declineFrom });
      setDraftApprove(null);
      setDraftDecline(null);
      await state.reload();
      setToast({
        message: `Confirmed gates: Approve < ${approveBelow}, Decline ≥ ${declineFrom}.`,
        tone: 'ok',
      });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to save gates.', tone: 'bad' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 py-6">
      <PageHeader
        title="Gate keeper"
        subtitle="Simulate approve and decline thresholds across today's 120 orders before committing."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              icon={<RotateCcw size={15} />}
              disabled={!dirty}
              onClick={() => {
                setDraftApprove(null);
                setDraftDecline(null);
              }}
            >
              Reset
            </Button>
            <Button
              variant="primary"
              icon={<ShieldCheck size={15} />}
              busy={saving}
              disabled={!dirty || !isAdmin}
              data-testid="confirm-gates-btn"
              onClick={() => void handleSave()}
            >
              Confirm & save gates
            </Button>
          </div>
        }
      />

      <DataState state={state} isEmpty={(d) => d.orders.length === 0}>
        {() => (
          <>
        {!isAdmin && (
          <Callout tone="info" title="Read-only simulation">
            You can test any threshold pair here. Only a Fraud lead can confirm and save new gates.
          </Callout>
        )}

        <Card className="grid gap-6 p-5 md:grid-cols-2">
          <Field
            label={`Approve gate (auto-approve below ${approveBelow})`}
            htmlFor="gate-approve-slider"
            hint={`Saved threshold: ${saved.approveBelow}`}
          >
            <input
              id="gate-approve-slider"
              data-testid="gate-approve-slider"
              type="range"
              min={5}
              max={declineFrom - 5}
              step={5}
              value={approveBelow}
              onChange={(e) => setDraftApprove(Number(e.target.value))}
              className="w-full accent-[var(--accent-9)]"
            />
          </Field>

          <Field
            label={`Decline gate (auto-decline from ${declineFrom})`}
            htmlFor="gate-decline-slider"
            hint={`Saved threshold: ${saved.declineFrom}`}
          >
            <input
              id="gate-decline-slider"
              data-testid="gate-decline-slider"
              type="range"
              min={approveBelow + 5}
              max={95}
              step={5}
              value={declineFrom}
              onChange={(e) => setDraftDecline(Number(e.target.value))}
              className="w-full accent-[var(--accent-9)]"
            />
          </Field>
        </Card>

        <StatStrip>
          <Stat
            label="Decline band"
            value={<span data-testid="sim-decline-count">{previewSim.declineCount}</span>}
            hint={`Saved: ${currentSim.declineCount} (${previewSim.totalDeclineCount} incl. VOI auto)`}
            tone={previewSim.declineCount !== currentSim.declineCount ? 'brand' : 'neutral'}
          />
          <Stat
            label="Expected loss"
            value={<span data-testid="sim-expected-loss">${previewSim.expectedLoss.toFixed(0)}</span>}
            hint={`Saved: $${currentSim.expectedLoss.toFixed(0)}`}
            tone={previewSim.expectedLoss < currentSim.expectedLoss ? 'ok' : 'warn'}
          />
          <Stat
            label="Human review queue"
            value={String(previewSim.humanReviewCount)}
            hint={`Review cost $${previewSim.reviewCostTotal.toFixed(0)}`}
          />
          <Stat
            label="Gift-pattern declines"
            value={String(previewSim.giftDeclineCount)}
            hint="Established gift buyers (> 90d)"
            tone={previewSim.giftDeclineCount > currentSim.giftDeclineCount ? 'bad' : 'neutral'}
          />
        </StatStrip>

        <SimpleBarChart
          title="Order score distribution (21 five-point bins)"
          summary={`Score distribution across 21 five-point bins with approve below ${approveBelow} and decline from ${declineFrom}.`}
          description={`Simulated gates: Approve < ${approveBelow} · Review ${approveBelow}–${declineFrom - 1} · Decline ≥ ${declineFrom}`}
          data={binData}
          xKey="bin"
          series={[{ key: 'orders', label: 'Orders' }]}
          height={260}
        />
          </>
        )}
      </DataState>

      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}
