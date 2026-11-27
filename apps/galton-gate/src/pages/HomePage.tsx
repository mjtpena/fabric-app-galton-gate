import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, HelpCircle, RotateCcw, ShieldCheck } from 'lucide-react';

import { useAsync, usePolling } from '@x10/shared/lib';
import { useApp } from '@x10/shared/runtime';
import {
  Badge,
  Button,
  DataState,
  Dialog,
  FloatingPanel,
  Kbd,
  Legend,
  LensBar,
  StagePage,
  Toast,
  TodayPanel,
  ViewAsSwitch,
  ViewToggle,
  supportsWebGL,
  useHotkeys,
  useThemeColors,
} from '@x10/shared/ui';

import { GaltonCanvas } from '../centrepiece/GaltonCanvas';
import { GaltonSvg } from '../centrepiece/GaltonSvg';
import { QueueList } from '../centrepiece/QueueList';
import type { LensKey, ViewRole } from '../centrepiece/types';
import { URGENT_SLACK_MIN } from '../domain/config';
import {
  checkPickWaveHold,
  computeRuleRates,
  evaluateReviewValue,
  isGiftPatternDecline,
  isUnresolved,
  pickWaveSlackMin,
  scoreToBin,
  simulateGates,
  type GateThresholds,
} from '../domain/rules';
import { loadBoardSnapshot, saveThresholds } from '../domain/store';
import type { Schema } from '../model';

const LENSES: Array<{ value: LensKey; label: string; description: string }> = [
  { value: 'score', label: 'Score', description: 'Approve, review, and decline bands' },
  { value: 'value_at_risk', label: 'At risk', description: 'Expected chargeback loss per order' },
  { value: 'signals', label: 'Signals', description: 'Number of risk pegs triggered' },
  { value: 'slack', label: 'Slack', description: 'Minutes remaining before pick wave cutoff' },
  { value: 'reviewer', label: 'Reviewer', description: 'Assignment and lead escalations' },
];

export function HomePage() {
  const { store, me, isAdmin } = useApp<Schema>();
  const actor = useMemo(
    () => ({ sub: me.sub, displayName: me.displayName, isAdmin }),
    [me.sub, me.displayName, isAdmin],
  );
  const colors = useThemeColors();
  const useCanvas = supportsWebGL();

  const [view, setView] = useState<'stage' | 'list'>('stage');
  const [lens, setLens] = useState<LensKey>('score');
  const [viewRole, setViewRole] = useState<ViewRole>(isAdmin ? 'lead' : 'reviewer');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [focusedRuleCode, setFocusedRuleCode] = useState<string | null>(null);
  const [activeTodayId, setActiveTodayId] = useState<string | null>(null);
  const [highlightIds, setHighlightIds] = useState<ReadonlySet<string>>(new Set());
  const [draftThresholds, setDraftThresholds] = useState<GateThresholds | null>(null);
  const [savingGates, setSavingGates] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [sideOpen, setSideOpen] = useState<boolean | undefined>(undefined);
  const [toast, setToast] = useState<{ message: string; tone?: 'ok' | 'bad' } | null>(null);

  const load = useCallback(() => loadBoardSnapshot(store), [store]);
  const state = useAsync(load, [load]);
  usePolling(() => void state.reload(), 5000);

  const now = useMemo(() => new Date(), [state.data]);

  const savedThresholds = state.data?.thresholds ?? { approveBelow: 30, declineFrom: 85 };
  const previewThresholds = draftThresholds ?? savedThresholds;
  const gatesDirty =
    previewThresholds.approveBelow !== savedThresholds.approveBelow ||
    previewThresholds.declineFrom !== savedThresholds.declineFrom;

  const orders = state.data?.orders ?? [];
  const rules = state.data?.rules ?? [];
  const chargebacks = state.data?.chargebacks ?? [];

  const ruleRates = useMemo(() => computeRuleRates(orders, rules, now), [orders, rules, now]);
  const sim = useMemo(
    () => simulateGates(orders, previewThresholds.approveBelow, previewThresholds.declineFrom),
    [orders, previewThresholds],
  );
  const savedSim = useMemo(
    () => simulateGates(orders, savedThresholds.approveBelow, savedThresholds.declineFrom),
    [orders, savedThresholds],
  );

  const todayItems = useMemo(() => {
    const urgent = orders.filter(
      (o) => isUnresolved(o.status) && pickWaveSlackMin(o, now) <= URGENT_SLACK_MIN,
    );
    const escalated = orders.filter((o) => o.status === 'escalated');
    const spikingRules = ruleRates.filter((r) => r.spiking);
    const approvedOrderNos = new Set(orders.filter((o) => o.status === 'approved').map((o) => o.orderNo));
    const cbOnApproved = chargebacks.filter((c) => approvedOrderNos.has(c.orderNo));
    const giftDeclines = orders.filter((o) => isGiftPatternDecline(o));

    return [
      {
        id: 'urgent-slack',
        title: 'Orders under 30m pick-wave slack',
        severity: urgent.length > 0 ? ('bad' as const) : ('ok' as const),
        value: String(urgent.length),
        unit: 'orders',
        lens: 'slack' as const,
        meta: urgent[0] ? `Tightest: ${urgent[0].orderNo}` : 'No wave risk',
        ids: urgent.map((o) => o.id),
      },
      {
        id: 'escalations',
        title: 'Escalations awaiting Fraud lead',
        severity: escalated.length > 0 ? ('warn' as const) : ('ok' as const),
        value: String(escalated.length),
        unit: 'waiting',
        lens: 'reviewer' as const,
        meta: escalated[0] ? `Top: ${escalated[0].orderNo} ($${escalated[0].amount.toFixed(0)})` : 'Queue clear',
        ids: escalated.map((o) => o.id),
      },
      {
        id: 'spiking-rules',
        title: 'Rules firing at ≥ 2× usual rate',
        severity: spikingRules.length > 0 ? ('warn' as const) : ('ok' as const),
        value: String(spikingRules.length),
        unit: 'pegs',
        lens: 'signals' as const,
        meta: spikingRules[0] ? `${spikingRules[0].label} (${spikingRules[0].lastHourCount}/h)` : 'Baseline steady',
        ruleCode: spikingRules[0]?.code ?? null,
        ids: [] as string[],
      },
      {
        id: 'cb-approved',
        title: 'Chargebacks on approved orders',
        severity: cbOnApproved.length > 0 ? ('bad' as const) : ('ok' as const),
        value: String(cbOnApproved.length),
        unit: 'alerts',
        lens: 'value_at_risk' as const,
        meta: cbOnApproved.length > 0 ? `$${cbOnApproved.reduce((s, c) => s + c.amount, 0).toFixed(0)} disputed` : 'None',
        ids: orders.filter((o) => cbOnApproved.some((c) => c.orderNo === o.orderNo)).map((o) => o.id),
      },
      {
        id: 'gift-declines',
        title: 'Declined orders matching gift pattern',
        severity: giftDeclines.length > 0 ? ('info' as const) : ('ok' as const),
        value: String(giftDeclines.length),
        unit: 'gifts',
        lens: 'score' as const,
        meta: 'Established accounts (> 90d)',
        ids: giftDeclines.map((o) => o.id),
      },
    ];
  }, [orders, ruleRates, chargebacks, now]);

  const handleSelectToday = (item: { id: string }) => {
    const match = todayItems.find((t) => t.id === item.id);
    if (!match) return;
    if (activeTodayId === match.id) {
      setActiveTodayId(null);
      setHighlightIds(new Set());
      setFocusedRuleCode(null);
      return;
    }
    setActiveTodayId(match.id);
    setLens(match.lens);
    if ('ruleCode' in match && match.ruleCode) {
      setFocusedRuleCode(match.ruleCode);
      setHighlightIds(new Set());
      setSelectedOrderId(null);
    } else {
      setFocusedRuleCode(null);
      setHighlightIds(new Set(match.ids));
      setSelectedOrderId(match.ids[0] ?? null);
    }
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSideOpen(false);
    }
  };

  const resetFocus = () => {
    setSelectedOrderId(null);
    setFocusedRuleCode(null);
    setActiveTodayId(null);
    setHighlightIds(new Set());
  };

  useHotkeys({
    'shift+?': () => setShowHelp((v) => !v),
    escape: () => {
      if (showHelp) setShowHelp(false);
      else resetFocus();
    },
  });

  const handleConfirmGates = async () => {
    if (!isAdmin) {
      setToast({ message: 'Only a Fraud lead can save gate thresholds.', tone: 'bad' });
      return;
    }
    setSavingGates(true);
    try {
      await saveThresholds(store, actor, previewThresholds);
      setDraftThresholds(null);
      await state.reload();
      setToast({
        message: `Saved gates: Approve < ${previewThresholds.approveBelow}, Decline ≥ ${previewThresholds.declineFrom}.`,
        tone: 'ok',
      });
    } catch (err) {
      setToast({ message: err instanceof Error ? err.message : 'Failed to save gates.', tone: 'bad' });
    } finally {
      setSavingGates(false);
    }
  };

  const legendItems = useMemo(() => {
    if (lens === 'slack') {
      return [
        { label: 'Held (≤ 15m)', color: colors.accent[9], shape: 'dot' as const },
        { label: 'Urgent (< 30m)', color: colors.warn, shape: 'dot' as const },
        { label: 'On-time queue', color: colors.info, shape: 'dot' as const },
        { label: 'Decided', color: colors.gray[7], shape: 'dot' as const },
      ];
    }
    if (lens === 'value_at_risk') {
      return [
        { label: 'Loss ≥ $250', color: colors.accent[9], shape: 'dot' as const },
        { label: 'Loss $60–$249', color: colors.warn, shape: 'dot' as const },
        { label: 'Loss < $60', color: colors.info, shape: 'dot' as const },
        { label: 'Ball size = order $', color: colors.gray[9], shape: 'ring' as const },
      ];
    }
    return [
      { label: `Approve (< ${previewThresholds.approveBelow})`, color: colors.info, shape: 'dot' as const },
      { label: 'Review / Escalated', color: colors.warn, shape: 'dot' as const },
      { label: `Decline (≥ ${previewThresholds.declineFrom})`, color: colors.accent[9], shape: 'dot' as const },
      { label: 'Brass gate (drag)', color: colors.dark ? '#f3cf7a' : '#9c6f20', shape: 'line' as const },
    ];
  }, [lens, colors, previewThresholds]);

  const selectedOrder = selectedOrderId ? orders.find((o) => o.id === selectedOrderId) ?? null : null;
  const openQueueCount = orders.filter((o) => isUnresolved(o.status)).length;
  const urgentCount = orders.filter(
    (o) => isUnresolved(o.status) && pickWaveSlackMin(o, now) <= URGENT_SLACK_MIN,
  ).length;

  const boardProps = {
    orders,
    rules,
    ruleRates,
    lens,
    viewRole,
    thresholds: savedThresholds,
    previewThresholds,
    onPreviewChange: setDraftThresholds,
    selectedOrderId,
    onSelectOrder: setSelectedOrderId,
    focusedRuleCode,
    onFocusRule: setFocusedRuleCode,
    highlightIds,
    now,
  };

  return (
    <DataState state={state} isEmpty={() => false}>
      {() => (
        <>
          <StagePage
        label="Galton fraud scoring board"
        view={view}
        title="The Galton board"
        meta={`${orders.length} orders · ${openQueueCount} in queue · ${urgentCount} under 30m slack`}
        breadcrumb={[
          { label: 'Drop zone', onClick: resetFocus },
          ...(selectedOrder
            ? [{ label: selectedOrder.orderNo }]
            : focusedRuleCode
              ? [{ label: rules.find((r) => r.code === focusedRuleCode)?.label ?? focusedRuleCode }]
              : [{ label: `Gates ${previewThresholds.approveBelow} / ${previewThresholds.declineFrom}` }]),
        ]}
        topRight={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              icon={<HelpCircle size={15} />}
              onClick={() => setShowHelp(true)}
              aria-label="Keyboard shortcuts"
            />
            <ViewToggle
              value={view}
              onChange={setView}
              stageLabel="Board"
              listLabel="Queue"
              glass={view === 'stage'}
            />
          </div>
        }
        lenses={<LensBar lenses={LENSES} value={lens} onChange={(v) => setLens(v as LensKey)} />}
        legend={<Legend title="Board key" items={legendItems} collapsible />}
        bottomRight={
          <ViewAsSwitch
            options={[
              { value: 'lead', label: 'Fraud lead' },
              { value: 'reviewer', label: 'Reviewer' },
            ]}
            value={viewRole}
            onChange={(v) => setViewRole(v as ViewRole)}
          />
        }
        side={
          <TodayPanel
            bare
            items={todayItems}
            activeId={activeTodayId ?? undefined}
            onSelect={handleSelectToday}
            date="Cyber Monday"
          />
        }
        sideOpen={sideOpen}
        onSideOpenChange={setSideOpen}
        sideCount={todayItems.reduce((sum, item) => sum + Number(item.value), 0)}
        stage={
          <div className="relative h-full w-full">
            {useCanvas ? <GaltonCanvas {...boardProps} /> : <GaltonSvg {...boardProps} />}

            {/* Live gate preview bar when dragged away from saved thresholds */}
            {gatesDirty && (
              <div
                data-testid="gate-preview-bar"
                className="pointer-events-auto absolute top-14 left-1/2 z-20 -translate-x-1/2"
              >
                <FloatingPanel padding="sm" className="flex flex-wrap items-center gap-3">
                  <div className="font-mono text-xs text-fg">
                    Preview <span className="font-semibold text-accent-11">{previewThresholds.approveBelow}</span> /{' '}
                    <span className="font-semibold text-accent-11">{previewThresholds.declineFrom}</span>
                    {' · '}Declines {savedSim.declineCount}→<strong>{sim.declineCount}</strong>
                    {' · '}Exp. loss ${sim.expectedLoss.toFixed(0)}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<RotateCcw size={13} />}
                      onClick={() => setDraftThresholds(null)}
                    >
                      Reset
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<ShieldCheck size={13} />}
                      busy={savingGates}
                      disabled={!isAdmin}
                      onClick={() => void handleConfirmGates()}
                    >
                      {isAdmin ? 'Confirm gates' : 'Lead required'}
                    </Button>
                  </div>
                </FloatingPanel>
              </div>
            )}

            {/* Focused order quick card */}
            {selectedOrder && (
              <div
                data-testid="stage-order-card"
                className="pointer-events-auto absolute bottom-20 left-4 z-20 max-w-xs"
              >
                <FloatingPanel padding="sm" title={`Order ${selectedOrder.orderNo}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-mono text-lg font-semibold text-fg">
                        Score {selectedOrder.score}{' '}
                        <span className="text-xs font-normal text-muted">
                          (Bin #{scoreToBin(selectedOrder.score)})
                        </span>
                      </div>
                      <div className="text-xs text-muted">
                        ${selectedOrder.amount.toFixed(0)} · VOI ${evaluateReviewValue(selectedOrder).valueOfInfo.toFixed(2)}
                      </div>
                    </div>
                    <Badge
                      tone={
                        selectedOrder.status === 'declined'
                          ? 'bad'
                          : selectedOrder.status === 'escalated'
                            ? 'warn'
                            : selectedOrder.status === 'approved'
                              ? 'ok'
                              : 'info'
                      }
                    >
                      {selectedOrder.status.replace('_', ' ')}
                    </Badge>
                  </div>
                  {checkPickWaveHold(selectedOrder, now).held && (
                    <div className="mt-1.5 text-xs font-medium text-bad-text">
                      Inside 15m pack cutoff — held to next wave
                    </div>
                  )}
                  <div className="mt-2.5 flex items-center justify-between">
                    <button
                      type="button"
                      className="text-xs text-muted hover:text-fg"
                      onClick={() => setSelectedOrderId(null)}
                    >
                      Clear
                    </button>
                    <Link
                      to={`/bench/${selectedOrder.id}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent-11 hover:underline"
                    >
                      Open on Review bench <ArrowRight size={12} />
                    </Link>
                  </div>
                </FloatingPanel>
              </div>
            )}
          </div>
        }
        list={
          <QueueList
            orders={orders}
            now={now}
            selectedOrderId={selectedOrderId}
            onSelectOrder={setSelectedOrderId}
          />
        }
      />

      <Dialog open={showHelp} onClose={() => setShowHelp(false)} title="Keyboard shortcuts">
        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between">
            <span>Switch board lens</span>
            <span className="flex gap-1">
              <Kbd>1</Kbd>–<Kbd>5</Kbd>
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Cycle View as (Lead / Reviewer)</span>
            <Kbd>V</Kbd>
          </div>
          <div className="flex items-center justify-between">
            <span>Toggle Board / Queue list</span>
            <Kbd>L</Kbd>
          </div>
          <div className="flex items-center justify-between">
            <span>Clear selection or close dialog</span>
            <Kbd>Esc</Kbd>
          </div>
        </div>
      </Dialog>

      {toast && (
        <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />
      )}
        </>
      )}
    </DataState>
  );
}
