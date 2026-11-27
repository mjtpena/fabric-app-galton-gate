import { useMemo, useRef, useState } from 'react';

import { useThemeColors } from '@x10/shared/ui';

import type { ShopOrder } from '../model';
import { BIN_COUNT, URGENT_SLACK_MIN } from '../domain/config';
import {
  bandForScore,
  computePegBounces,
  evaluateReviewValue,
  isUnresolved,
  parseSignals,
  pickWaveSlackMin,
  scoreToBin,
} from '../domain/rules';
import type { GaltonBoardProps } from './types';

const VB_W = 880;
const VB_H = 560;
const PAD_X = 44;
const PAD_TOP = 54;
const BOARD_W = VB_W - PAD_X * 2;
const PEG_TOP = 88;
const PEG_H = 190;
const BIN_TOP = 304;
const BIN_BOTTOM = 490;
const BIN_W = BOARD_W / BIN_COUNT;

function scoreToX(s: number): number {
  return PAD_X + (Math.max(0, Math.min(100, s)) / 100) * BOARD_W;
}

function ballRadius(amount: number): number {
  return Math.max(4, Math.min(9.5, 3.8 + Math.sqrt(Math.max(10, amount)) * 0.2));
}

export function GaltonSvg({
  orders,
  rules,
  ruleRates,
  lens,
  viewRole,
  previewThresholds,
  onPreviewChange,
  selectedOrderId,
  onSelectOrder,
  focusedRuleCode,
  onFocusRule,
  highlightIds,
  now,
}: GaltonBoardProps) {
  const colors = useThemeColors();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<'approve' | 'decline' | null>(null);

  const dark = colors.dark;
  const brass = dark ? '#d4a853' : '#9c6f20';
  const brassBright = dark ? '#f3cf7a' : '#c08b28';

  const { pegs, balls, maxFire } = useMemo(() => {
    const rateMap = new Map(ruleRates.map((r) => [r.code, r]));
    const pegList = rules.map((rule, idx) => {
      const row = Math.floor(idx / 3);
      const col = idx % 3;
      const rowOffset = row % 2 === 1 ? 0.08 : -0.04;
      const fx = 0.2 + col * 0.3 + rowOffset;
      const fy = (row + 0.5) / 3;
      const rate = rateMap.get(rule.code);
      return {
        ...rule,
        x: PAD_X + BOARD_W * fx,
        y: PEG_TOP + PEG_H * fy,
        lastHour: rate?.lastHourCount ?? 0,
        spiking: rate?.spiking ?? false,
      };
    });

    const bins: ShopOrder[][] = Array.from({ length: BIN_COUNT }, () => []);
    for (const o of orders) bins[scoreToBin(o.score)].push(o);

    const ballList: Array<{ order: ShopOrder; cx: number; cy: number; r: number }> = [];
    for (let b = 0; b < BIN_COUNT; b++) {
      const list = bins[b].sort((a, c) => a.orderNo.localeCompare(c.orderNo));
      let yCursor = BIN_BOTTOM - 6;
      const colCenter = PAD_X + (b + 0.5) * BIN_W;
      for (let i = 0; i < list.length; i++) {
        const order = list[i];
        const r = ballRadius(order.amount);
        const stagger = list.length > 7 ? (i % 2 === 0 ? -r * 0.5 : r * 0.5) : 0;
        const step = list.length > 7 ? r * 1.15 : r * 1.8;
        const cy = Math.max(BIN_TOP + r + 4, yCursor - r);
        ballList.push({ order, cx: colCenter + stagger, cy, r });
        yCursor -= step;
      }
    }

    return {
      pegs: pegList,
      balls: ballList,
      maxFire: Math.max(1, ...pegList.map((p) => p.lastHour)),
    };
  }, [orders, rules, ruleRates]);

  const colorFor = (order: ShopOrder) => {
    const band = bandForScore(order.score, previewThresholds.approveBelow, previewThresholds.declineFrom);
    if (lens === 'score') {
      if (order.status === 'escalated') return colors.warn;
      if (band === 'decline') return colors.accent[9];
      if (band === 'review') return colors.warn;
      return colors.info;
    }
    if (lens === 'value_at_risk') {
      const voi = evaluateReviewValue(order);
      return voi.expectedLoss >= 250 ? colors.accent[9] : voi.expectedLoss >= 60 ? colors.warn : colors.info;
    }
    if (lens === 'signals') {
      const n = parseSignals(order.signals).length;
      return n >= 4 ? colors.accent[9] : n >= 2 ? colors.warn : colors.gray[8];
    }
    if (lens === 'slack') {
      if (!isUnresolved(order.status)) return colors.gray[7];
      const slack = pickWaveSlackMin(order, now);
      return slack <= 15 ? colors.accent[9] : slack <= URGENT_SLACK_MIN ? colors.warn : colors.info;
    }
    if (order.status === 'escalated') return colors.accent[9];
    if (order.reviewerName?.startsWith('Devon')) return colors.info;
    if (order.reviewerName?.startsWith('Priya')) return colors.warn;
    return colors.gray[8];
  };

  const activeOrder = selectedOrderId ? orders.find((o) => o.id === selectedOrderId) : null;
  const activeBall = activeOrder ? balls.find((b) => b.order.id === activeOrder.id) : null;
  const activePath = useMemo(() => {
    if (!activeOrder || !activeBall) return '';
    const bounces = computePegBounces(activeOrder, rules);
    const pts: string[] = [`M ${PAD_X + BOARD_W * 0.5} ${PAD_TOP + 12}`];
    bounces.forEach((b, idx) => {
      const peg = pegs[idx];
      if (peg) pts.push(`L ${peg.x + b.dir * 12} ${peg.y}`);
    });
    pts.push(`L ${activeBall.cx} ${activeBall.cy}`);
    return pts.join(' ');
  }, [activeOrder, activeBall, rules, pegs]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const vbX = ((e.clientX - rect.left) / rect.width) * VB_W;
    const snapped = Math.max(5, Math.min(95, Math.round(((vbX - PAD_X) / BOARD_W) * 20) * 5));
    if (dragging === 'approve') {
      onPreviewChange({
        ...previewThresholds,
        approveBelow: Math.min(snapped, previewThresholds.declineFrom - 5),
      });
    } else {
      onPreviewChange({
        ...previewThresholds,
        declineFrom: Math.max(snapped, previewThresholds.approveBelow + 5),
      });
    }
  };

  const approveX = scoreToX(previewThresholds.approveBelow);
  const declineX = scoreToX(previewThresholds.declineFrom);

  return (
    <div
      data-testid="galton-svg-wrap"
      className="flex h-full w-[calc(100%-var(--side-w,0px))] items-center justify-center p-2"
    >
      <svg
        ref={svgRef}
        data-testid="galton-svg"
        role="img"
        aria-label="Galton fraud scoring board (SVG fallback)"
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="max-h-full w-full max-w-[960px] select-none touch-none"
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
      >
        {/* Board frame */}
        <rect
          x={PAD_X - 14}
          y={PAD_TOP}
          width={BOARD_W + 28}
          height={BIN_BOTTOM - PAD_TOP + 26}
          rx={16}
          fill={dark ? 'rgba(28, 24, 30, 0.72)' : 'rgba(247, 243, 238, 0.86)'}
          stroke={dark ? 'rgba(212,168,83,0.28)' : 'rgba(156,111,32,0.25)'}
          strokeWidth={1.5}
        />

        {/* Band washes */}
        <rect
          x={PAD_X}
          y={BIN_TOP}
          width={Math.max(0, approveX - PAD_X)}
          height={BIN_BOTTOM - BIN_TOP}
          fill={dark ? 'rgba(90, 150, 210, 0.08)' : 'rgba(40, 100, 170, 0.06)'}
        />
        <rect
          x={approveX}
          y={BIN_TOP}
          width={Math.max(0, declineX - approveX)}
          height={BIN_BOTTOM - BIN_TOP}
          fill={dark ? 'rgba(218, 165, 65, 0.08)' : 'rgba(190, 130, 30, 0.07)'}
        />
        <rect
          x={declineX}
          y={BIN_TOP}
          width={Math.max(0, PAD_X + BOARD_W - declineX)}
          height={BIN_BOTTOM - BIN_TOP}
          fill={dark ? 'rgba(215, 60, 90, 0.12)' : 'rgba(195, 35, 70, 0.08)'}
        />

        {/* 21 bin dividers */}
        {Array.from({ length: BIN_COUNT + 1 }, (_, b) => (
          <line
            key={b}
            x1={PAD_X + b * BIN_W}
            y1={BIN_TOP}
            x2={PAD_X + b * BIN_W}
            y2={BIN_BOTTOM}
            stroke={dark ? 'rgba(255,245,235,0.08)' : 'rgba(42,32,26,0.09)'}
          />
        ))}

        {/* Score axis */}
        {Array.from({ length: 11 }, (_, i) => i * 10).map((s) => (
          <text
            key={s}
            x={scoreToX(s)}
            y={BIN_BOTTOM + 16}
            textAnchor="middle"
            fontSize={10}
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            fill={colors.muted}
          >
            {s}
          </text>
        ))}

        {/* Active deterministic signal path */}
        {activePath && (
          <path
            d={activePath}
            fill="none"
            stroke={colors.accent[9]}
            strokeWidth={2.2}
            strokeDasharray="5 4"
          />
        )}

        {/* 9 labelled pegs */}
        {pegs.map((peg) => {
          const intensity = peg.lastHour / maxFire;
          const isFocused = focusedRuleCode === peg.code;
          const shortLabel = peg.label.length > 24 ? `${peg.label.slice(0, 22)}…` : peg.label;
          return (
            <g
              key={peg.code}
              className="cursor-pointer"
              onClick={() => onFocusRule(isFocused ? null : peg.code)}
            >
              <circle
                cx={peg.x}
                cy={peg.y}
                r={10 + intensity * 14 + (isFocused ? 6 : 0)}
                fill={peg.spiking || isFocused ? colors.accent[9] : brassBright}
                opacity={0.12 + intensity * 0.22}
              />
              <circle
                cx={peg.x}
                cy={peg.y}
                r={isFocused ? 7.5 : 5.5}
                fill={!peg.enabled ? colors.gray[6] : peg.spiking ? colors.accent[9] : brassBright}
                stroke={dark ? 'rgba(255,255,255,0.35)' : 'rgba(40,28,12,0.35)'}
                strokeWidth={1.2}
              />
              <text
                x={peg.x}
                y={peg.y - 11}
                textAnchor="middle"
                fontSize={10.5}
                fontWeight={600}
                fill={peg.enabled ? colors.text : colors.muted}
              >
                {shortLabel}
              </text>
              <text
                x={peg.x}
                y={peg.y + 16}
                textAnchor="middle"
                fontSize={9.5}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill={peg.spiking ? colors.accent[11] : colors.muted}
              >
                {peg.points > 0 ? `+${peg.points}` : peg.points} · {peg.lastHour}/h
              </text>
            </g>
          );
        })}

        {/* Order balls */}
        {balls.map(({ order, cx, cy, r }) => {
          const matchesRule =
            !focusedRuleCode || parseSignals(order.signals).some((s) => s.code === focusedRuleCode);
          const matchesRole =
            viewRole === 'lead' || isUnresolved(order.status) || order.id === selectedOrderId;
          const matchesHighlight = !highlightIds || highlightIds.size === 0 || highlightIds.has(order.id);
          const dimmed = !matchesRule || !matchesRole || !matchesHighlight;
          const isSelected = order.id === selectedOrderId;
          return (
            <g
              key={order.id}
              data-testid={`ball-${order.orderNo}`}
              className="cursor-pointer"
              onClick={() => onSelectOrder(order.id)}
            >
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill={colorFor(order)}
                opacity={dimmed ? 0.2 : 0.94}
                stroke={isSelected ? colors.text : 'none'}
                strokeWidth={isSelected ? 2 : 0}
              />
            </g>
          );
        })}

        {/* Draggable brass gates */}
        {[
          { key: 'approve' as const, x: approveX, label: `APPR < ${previewThresholds.approveBelow}` },
          { key: 'decline' as const, x: declineX, label: `DECL ≥ ${previewThresholds.declineFrom}` },
        ].map((g) => (
          <g
            key={g.key}
            data-testid={`svg-gate-${g.key}`}
            className="cursor-ew-resize"
            onPointerDown={(e) => {
              e.stopPropagation();
              setDragging(g.key);
            }}
          >
            <line
              x1={g.x}
              y1={BIN_TOP - 16}
              x2={g.x}
              y2={BIN_BOTTOM + 2}
              stroke={dragging === g.key ? brassBright : brass}
              strokeWidth={dragging === g.key ? 3.5 : 2.5}
            />
            <rect
              x={g.x - 40}
              y={BIN_TOP - 32}
              width={80}
              height={22}
              rx={11}
              fill={dark ? '#2a2217' : '#fdf6e7'}
              stroke={dragging === g.key ? brassBright : brass}
              strokeWidth={1.5}
            />
            <text
              x={g.x}
              y={BIN_TOP - 18}
              textAnchor="middle"
              fontSize={10}
              fontWeight={600}
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              fill={dark ? '#f3cf7a' : '#7a5210'}
            >
              {g.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
