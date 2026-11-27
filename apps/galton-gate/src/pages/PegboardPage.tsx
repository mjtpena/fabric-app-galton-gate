import { useCallback, useMemo, useState } from 'react';
import { Save } from 'lucide-react';

import { useAsync } from '@x10/shared/lib';
import { useApp } from '@x10/shared/runtime';
import {
  Badge,
  Button,
  Callout,
  DataState,
  Input,
  PageHeader,
  Switch,
  Table,
  TableWrap,
  Td,
  Th,
  Toast,
  Tr,
} from '@x10/shared/ui';

import { computeRuleRates } from '../domain/rules';
import { loadBoardSnapshot, updateRiskRule } from '../domain/store';
import type { RiskRule, Schema } from '../model';

export function PegboardPage() {
  const { store, me, isAdmin } = useApp<Schema>();
  const actor = useMemo(
    () => ({ sub: me.sub, displayName: me.displayName, isAdmin }),
    [me.sub, me.displayName, isAdmin],
  );
  const load = useCallback(() => loadBoardSnapshot(store), [store]);
  const state = useAsync(load, [load]);

  const [draftPoints, setDraftPoints] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone?: 'ok' | 'bad' } | null>(null);

  const now = useMemo(() => new Date(), [state.data]);
  const orders = state.data?.orders ?? [];
  const rules = state.data?.rules ?? [];
  const rates = useMemo(() => computeRuleRates(orders, rules, now), [orders, rules, now]);
  const rateMap = useMemo(() => new Map(rates.map((r) => [r.code, r])), [rates]);

  const handleSavePoints = async (rule: RiskRule) => {
    const raw = draftPoints[rule.id];
    const pts = raw !== undefined ? Number(raw) : rule.points;
    setSavingId(rule.id);
    try {
      await updateRiskRule(store, rule.id, actor, { points: pts });
      setDraftPoints((prev) => {
        const next = { ...prev };
        delete next[rule.id];
        return next;
      });
      await state.reload();
      setToast({ message: `Updated ${rule.label} to ${pts > 0 ? `+${pts}` : pts} pts.`, tone: 'ok' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to update rule.', tone: 'bad' });
    } finally {
      setSavingId(null);
    }
  };

  const handleToggle = async (rule: RiskRule, enabled: boolean) => {
    setSavingId(rule.id);
    try {
      await updateRiskRule(store, rule.id, actor, { enabled });
      await state.reload();
      setToast({ message: `${rule.label} ${enabled ? 'enabled' : 'disabled'}.`, tone: 'ok' });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Unable to toggle rule.', tone: 'bad' });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] space-y-5 py-6">
      <PageHeader
        title="Pegboard"
        subtitle="Calibrate the nine scoring pegs (−30 to +60 points) and monitor last-hour firing spikes."
      />

      <DataState state={state} isEmpty={(d) => d.rules.length === 0}>
        {() => (
          <>
        {!isAdmin && (
          <Callout tone="info" title="Fraud lead permissions required">
            Peg weights and active toggles are editable by a Fraud lead only.
          </Callout>
        )}

        <TableWrap label="Risk scoring pegs">
          <Table>
            <thead>
              <tr>
                <Th>Peg code</Th>
                <Th>Signal label</Th>
                <Th numeric>Last hour</Th>
                <Th numeric>Baseline / h</Th>
                <Th>Rate</Th>
                <Th numeric>Points (−30..60)</Th>
                <Th>Enabled</Th>
                <Th>Action</Th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => {
                const rate = rateMap.get(rule.code);
                const val = draftPoints[rule.id] ?? String(rule.points);
                const dirty = draftPoints[rule.id] !== undefined && Number(val) !== rule.points;
                return (
                  <Tr key={rule.id}>
                    <Td className="font-mono text-xs">{rule.code}</Td>
                    <Td className="font-medium">{rule.label}</Td>
                    <Td numeric>{rate?.lastHourCount ?? 0}</Td>
                    <Td numeric>{(rate?.baselinePerHour ?? 0).toFixed(1)}</Td>
                    <Td>
                      {rate?.spiking ? (
                        <Badge tone="bad">≥ 2× spike ({rate.ratio.toFixed(1)}×)</Badge>
                      ) : (
                        <Badge tone="neutral">Normal</Badge>
                      )}
                    </Td>
                    <Td numeric>
                      <Input
                        aria-label={`Points for ${rule.code}`}
                        type="number"
                        min={-30}
                        max={60}
                        controlSize="sm"
                        className="ml-auto w-20 text-right font-mono"
                        disabled={!isAdmin}
                        value={val}
                        onChange={(e) =>
                          setDraftPoints((prev) => ({ ...prev, [rule.id]: e.target.value }))
                        }
                      />
                    </Td>
                    <Td>
                      <Switch
                        label={`Enable ${rule.label}`}
                        checked={rule.enabled}
                        disabled={!isAdmin || savingId === rule.id}
                        onChange={(checked) => void handleToggle(rule, checked)}
                      />
                    </Td>
                    <Td>
                      <Button
                        size="sm"
                        variant={dirty ? 'primary' : 'ghost'}
                        icon={<Save size={13} />}
                        disabled={!isAdmin || !dirty}
                        busy={savingId === rule.id}
                        onClick={() => void handleSavePoints(rule)}
                      >
                        Save
                      </Button>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </TableWrap>
          </>
        )}
      </DataState>

      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}
