import { useEffect, useMemo, useRef, useState } from 'react';

import { useReducedMotion, useThemeColors } from '@x10/shared/ui';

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

interface BallPos {
  order: ShopOrder;
  bin: number;
  cx: number;
  cy: number;
  r: number;
  targetY: number;
  startY: number;
  delay: number;
}

interface PegPos {
  code: string;
  label: string;
  points: number;
  x: number;
  y: number;
  row: number;
  lastHour: number;
  spiking: boolean;
  enabled: boolean;
}

const SHORT_PEG_LABELS: Record<string, string> = {
  avs_none: 'AVS none',
  avs_partial: 'AVS part',
  ship_bill_mismatch: 'Ship≠bill',
  gift_pattern: 'Gift >90d',
  velocity_3: 'Vel 3–5',
  velocity_6: 'Vel 6+',
  new_account: 'New acct',
  high_value_3x: '>3× med',
  cross_border: 'X-border',
};

function ballRadius(amount: number): number {
  return Math.max(4.5, Math.min(10.5, 4 + Math.sqrt(Math.max(10, amount)) * 0.22));
}

function ballColor(
  order: ShopOrder,
  lens: GaltonBoardProps['lens'],
  thresholds: GaltonBoardProps['previewThresholds'],
  colors: ReturnType<typeof useThemeColors>,
  now: Date,
): string {
  const band = bandForScore(order.score, thresholds.approveBelow, thresholds.declineFrom);
  switch (lens) {
    case 'score':
      if (order.status === 'escalated') return colors.warn;
      if (band === 'decline') return colors.accent[9];
      if (band === 'review') return colors.warn;
      return colors.info;
    case 'value_at_risk': {
      const voi = evaluateReviewValue(order);
      if (voi.expectedLoss >= 250) return colors.accent[9];
      if (voi.expectedLoss >= 60) return colors.warn;
      return colors.info;
    }
    case 'signals': {
      const count = parseSignals(order.signals).length;
      if (count >= 4) return colors.accent[9];
      if (count >= 2) return colors.warn;
      return colors.gray[8];
    }
    case 'slack': {
      if (!isUnresolved(order.status)) return colors.gray[7];
      const slack = pickWaveSlackMin(order, now);
      if (slack <= 15) return colors.accent[9];
      if (slack <= URGENT_SLACK_MIN) return colors.warn;
      return colors.info;
    }
    case 'reviewer': {
      if (order.status === 'escalated') return colors.accent[9];
      if (order.reviewerName?.startsWith('Devon')) return colors.info;
      if (order.reviewerName?.startsWith('Priya')) return colors.warn;
      if (order.reviewerName?.startsWith('Nina')) return colors.accent[11];
      return colors.gray[8];
    }
  }
}

export function GaltonCanvas({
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const reducedMotion = useReducedMotion();
  const colors = useThemeColors();
  const [size, setSize] = useState({ width: 920, height: 640 });
  const [draggingGate, setDraggingGate] = useState<'approve' | 'decline' | null>(null);
  const [hoveredOrderId, setHoveredOrderId] = useState<string | null>(null);
  const animStartRef = useRef<number>(performance.now());

  // Track container dimensions
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 100 || rect.height < 100) return;
      setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Geometry metrics
  const layout = useMemo(() => {
    const padX = Math.max(28, Math.min(64, size.width * 0.06));
    const padTop = 74;
    const padBottom = 104;
    const boardW = Math.max(260, size.width - padX * 2);
    const boardH = Math.max(300, size.height - padTop - padBottom);
    const pegTop = padTop + 34;
    const pegAreaH = boardH * 0.44;
    const binTop = pegTop + pegAreaH + 22;
    const binBottom = padTop + boardH;
    const binW = boardW / BIN_COUNT;

    // Place the 9 pegs in 3 staggered rows (3, 3, 3) like a winter brass Galton pegboard
    const rateMap = new Map(ruleRates.map((r) => [r.code, r]));
    const pegs: PegPos[] = rules.map((rule, idx) => {
      const row = Math.floor(idx / 3);
      const col = idx % 3;
      const rowOffset = row % 2 === 1 ? 0.08 : -0.04;
      const fx = 0.2 + col * 0.3 + rowOffset;
      const fy = (row + 0.5) / 3;
      const rate = rateMap.get(rule.code);
      return {
        code: rule.code,
        label: rule.label,
        points: rule.points,
        x: padX + boardW * fx,
        y: pegTop + pegAreaH * fy,
        row,
        lastHour: rate?.lastHourCount ?? 0,
        spiking: rate?.spiking ?? false,
        enabled: rule.enabled,
      };
    });

    // Pack balls deterministically into the 21 five-point bins
    const bins: ShopOrder[][] = Array.from({ length: BIN_COUNT }, () => []);
    for (const order of orders) {
      bins[scoreToBin(order.score)].push(order);
    }
    const balls: BallPos[] = [];
    for (let b = 0; b < BIN_COUNT; b++) {
      const list = bins[b].sort((a, c) => a.orderNo.localeCompare(c.orderNo));
      let yCursor = binBottom - 8;
      const colCenter = padX + (b + 0.5) * binW;
      for (let i = 0; i < list.length; i++) {
        const order = list[i];
        const r = ballRadius(order.amount);
        // Subtle 2-column stagger inside bin when tall so balls never overflow top
        const staggerX = list.length > 7 ? (i % 2 === 0 ? -r * 0.55 : r * 0.55) : 0;
        const stepY = list.length > 7 ? r * 1.15 : r * 1.85;
        const cy = Math.max(binTop + r + 4, yCursor - r);
        balls.push({
          order,
          bin: b,
          cx: colCenter + staggerX,
          cy,
          r,
          targetY: cy,
          startY: padTop - 16,
          delay: (b * 28 + i * 35) % 900,
        });
        yCursor -= stepY;
      }
    }

    const scoreToX = (s: number) => padX + (Math.max(0, Math.min(100, s)) / 100) * boardW;
    const xToScore = (x: number) =>
      Math.max(5, Math.min(95, Math.round(((x - padX) / boardW) * 20) * 5));

    return {
      padX,
      padTop,
      padBottom,
      boardW,
      boardH,
      pegTop,
      pegAreaH,
      binTop,
      binBottom,
      binW,
      pegs,
      balls,
      scoreToX,
      xToScore,
    };
  }, [orders, rules, ruleRates, size]);

  // Draw loop (runs once under reducedMotion, animates gentle drop on load otherwise)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);

    let raf = 0;
    const dark = colors.dark;
    const brass = dark ? '#d4a853' : '#9c6f20';
    const brassBright = dark ? '#f3cf7a' : '#c08b28';
    const woodFrame = dark ? 'rgba(28, 24, 30, 0.72)' : 'rgba(247, 243, 238, 0.82)';
    const binDivider = dark ? 'rgba(255, 245, 235, 0.08)' : 'rgba(42, 32, 26, 0.09)';

    const render = (nowTs: number) => {
      const elapsed = reducedMotion ? 2000 : nowTs - animStartRef.current;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size.width, size.height);

      // Subtle architectural board backing
      const { padX, padTop, boardW, boardH, binTop, binBottom, binW, pegs, balls, scoreToX } = layout;
      ctx.fillStyle = woodFrame;
      ctx.strokeStyle = dark ? 'rgba(212,168,83,0.22)' : 'rgba(156,111,32,0.22)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(padX - 14, padTop - 8, boardW + 28, boardH + 28, 16);
      ctx.fill();
      ctx.stroke();

      // Band wash zones behind bins (never red+green: crimson decline, warm amber review, cool slate/blue approve)
      const approveX = scoreToX(previewThresholds.approveBelow);
      const declineX = scoreToX(previewThresholds.declineFrom);

      ctx.fillStyle = dark ? 'rgba(90, 150, 210, 0.08)' : 'rgba(40, 100, 170, 0.06)';
      ctx.fillRect(padX, binTop, approveX - padX, binBottom - binTop);

      ctx.fillStyle = dark ? 'rgba(218, 165, 65, 0.08)' : 'rgba(190, 130, 30, 0.07)';
      ctx.fillRect(approveX, binTop, declineX - approveX, binBottom - binTop);

      ctx.fillStyle = dark ? 'rgba(215, 60, 90, 0.12)' : 'rgba(195, 35, 70, 0.08)';
      ctx.fillRect(declineX, binTop, padX + boardW - declineX, binBottom - binTop);

      // 21 bin dividers + score axis labels
      ctx.strokeStyle = binDivider;
      ctx.lineWidth = 1;
      for (let b = 0; b <= BIN_COUNT; b++) {
        const x = padX + b * binW;
        ctx.beginPath();
        ctx.moveTo(x, binTop);
        ctx.lineTo(x, binBottom);
        ctx.stroke();
      }
      ctx.fillStyle = colors.muted;
      ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      for (let s = 0; s <= 100; s += 10) {
        ctx.fillText(String(s), scoreToX(s), binBottom + 15);
      }

      // If an order is selected or hovered, draw its deterministic Galton path through the 9 pegs
      const activeId = selectedOrderId ?? hoveredOrderId;
      const activeOrder = activeId ? orders.find((o) => o.id === activeId) : null;
      if (activeOrder && pegs.length > 0) {
        const bounces = computePegBounces(activeOrder, rules);
        const targetBall = balls.find((b) => b.order.id === activeOrder.id);
        ctx.save();
        ctx.strokeStyle = colors.accent[9];
        ctx.lineWidth = 2.2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(padX + boardW * 0.5, padTop + 4);
        bounces.forEach((b, idx) => {
          const peg = pegs[idx];
          if (!peg) return;
          ctx.lineTo(peg.x + b.dir * 12, peg.y);
        });
        if (targetBall) {
          ctx.lineTo(targetBall.cx, targetBall.cy);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Draw the 9 labelled brass pegs with fire-rate glow
      const maxFire = Math.max(1, ...pegs.map((p) => p.lastHour));
      for (const peg of pegs) {
        const intensity = peg.lastHour / maxFire;
        const isFocused = focusedRuleCode === peg.code;

        if (intensity > 0.05 || isFocused) {
          const glowR = 12 + intensity * 16 + (isFocused ? 8 : 0);
          const grad = ctx.createRadialGradient(peg.x, peg.y, 2, peg.x, peg.y, glowR);
          if (peg.spiking || isFocused) {
            grad.addColorStop(0, dark ? 'rgba(230, 68, 102, 0.55)' : 'rgba(205, 36, 74, 0.35)');
            grad.addColorStop(1, 'rgba(230, 68, 102, 0)');
          } else {
            grad.addColorStop(0, dark ? 'rgba(243, 207, 122, 0.45)' : 'rgba(192, 139, 40, 0.30)');
            grad.addColorStop(1, 'rgba(243, 207, 122, 0)');
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(peg.x, peg.y, glowR, 0, Math.PI * 2);
          ctx.fill();
        }

        // Brass peg pin
        ctx.fillStyle = !peg.enabled
          ? colors.gray[6]
          : peg.spiking
            ? colors.accent[9]
            : brassBright;
        ctx.strokeStyle = dark ? 'rgba(255,255,255,0.35)' : 'rgba(40,28,12,0.35)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(peg.x, peg.y, isFocused ? 7.5 : 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Concise peg label + points (compact on narrow viewports to prevent overlap)
        ctx.fillStyle = peg.enabled ? colors.text : colors.muted;
        const compact = size.width < 560;
        ctx.font = compact
          ? '600 9.5px system-ui, -apple-system, sans-serif'
          : '600 10.5px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        const shortLabel = compact
          ? (SHORT_PEG_LABELS[peg.code] ?? peg.code)
          : peg.label.length > 26
            ? `${peg.label.slice(0, 24)}…`
            : peg.label;
        ctx.fillText(shortLabel, peg.x, peg.y - 11);

        ctx.fillStyle = peg.spiking ? colors.accent[11] : colors.muted;
        ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        const ptsText = `${peg.points > 0 ? '+' : ''}${peg.points} · ${peg.lastHour}/h`;
        ctx.fillText(ptsText, peg.x, peg.y + 16);
      }

      // Draw balls
      for (const b of balls) {
        const t = reducedMotion ? 1 : Math.max(0, Math.min(1, (elapsed - b.delay) / 680));
        const ease = 1 - Math.pow(1 - t, 3);
        const drawY = b.startY + (b.targetY - b.startY) * ease;

        const matchesRule =
          !focusedRuleCode || parseSignals(b.order.signals).some((s) => s.code === focusedRuleCode);
        const matchesRole =
          viewRole === 'lead' || isUnresolved(b.order.status) || b.order.id === selectedOrderId;
        const matchesHighlight = !highlightIds || highlightIds.size === 0 || highlightIds.has(b.order.id);
        const dimmed = !matchesRule || !matchesRole || !matchesHighlight;
        const isSelected = b.order.id === selectedOrderId || b.order.id === hoveredOrderId;

        ctx.save();
        ctx.globalAlpha = dimmed ? 0.2 : 0.94;
        ctx.fillStyle = ballColor(b.order, lens, previewThresholds, colors, now);
        ctx.beginPath();
        ctx.arc(b.cx, drawY, b.r, 0, Math.PI * 2);
        ctx.fill();

        // Specular glass sheen
        ctx.fillStyle = 'rgba(255,255,255,0.34)';
        ctx.beginPath();
        ctx.arc(b.cx - b.r * 0.28, drawY - b.r * 0.28, b.r * 0.32, 0, Math.PI * 2);
        ctx.fill();

        if (isSelected) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = colors.text;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(b.cx, drawY, b.r + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw the two draggable brass gates across the bins
      const drawGate = (x: number, label: string, scoreVal: number, isActive: boolean) => {
        ctx.save();
        ctx.strokeStyle = isActive ? brassBright : brass;
        ctx.lineWidth = isActive ? 3.5 : 2.5;
        ctx.beginPath();
        ctx.moveTo(x, binTop - 16);
        ctx.lineTo(x, binBottom + 2);
        ctx.stroke();

        // Brass pill handle at top of gate
        const pillW = 76;
        const pillH = 22;
        ctx.fillStyle = dark ? '#2a2217' : '#fdf6e7';
        ctx.strokeStyle = isActive ? brassBright : brass;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(x - pillW / 2, binTop - 32, pillW, pillH, 11);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = dark ? '#f3cf7a' : '#7a5210';
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${label} ${scoreVal}`, x, binTop - 18);
        ctx.restore();
      };

      drawGate(approveX, 'APPR <', previewThresholds.approveBelow, draggingGate === 'approve');
      drawGate(declineX, 'DECL ≥', previewThresholds.declineFrom, draggingGate === 'decline');

      ctx.restore();

      if (!reducedMotion && elapsed < 1700) {
        raf = requestAnimationFrame(render);
      }
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [
    layout,
    orders,
    rules,
    lens,
    viewRole,
    previewThresholds,
    selectedOrderId,
    hoveredOrderId,
    focusedRuleCode,
    highlightIds,
    reducedMotion,
    colors,
    size,
    draggingGate,
    now,
  ]);

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getPointerPos(e);
    const approveX = layout.scoreToX(previewThresholds.approveBelow);
    const declineX = layout.scoreToX(previewThresholds.declineFrom);

    // Hit-test brass gate rails / handles first
    if (y >= layout.binTop - 40 && y <= layout.binBottom + 10) {
      if (Math.abs(x - declineX) <= 22) {
        setDraggingGate('decline');
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      if (Math.abs(x - approveX) <= 22) {
        setDraggingGate('approve');
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Hit-test pegs
    for (const peg of layout.pegs) {
      if (Math.hypot(x - peg.x, y - peg.y) <= 18) {
        onFocusRule(focusedRuleCode === peg.code ? null : peg.code);
        return;
      }
    }

    // Hit-test balls
    for (let i = layout.balls.length - 1; i >= 0; i--) {
      const b = layout.balls[i];
      if (Math.hypot(x - b.cx, y - b.cy) <= b.r + 5) {
        onSelectOrder(b.order.id);
        return;
      }
    }

    onSelectOrder(null);
    onFocusRule(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getPointerPos(e);
    if (draggingGate) {
      const nextScore = layout.xToScore(x);
      if (draggingGate === 'approve') {
        const clamped = Math.min(nextScore, previewThresholds.declineFrom - 5);
        if (clamped !== previewThresholds.approveBelow) {
          onPreviewChange({ ...previewThresholds, approveBelow: clamped });
        }
      } else {
        const clamped = Math.max(nextScore, previewThresholds.approveBelow + 5);
        if (clamped !== previewThresholds.declineFrom) {
          onPreviewChange({ ...previewThresholds, declineFrom: clamped });
        }
      }
      return;
    }

    // Hover ball detection
    let found: string | null = null;
    for (let i = layout.balls.length - 1; i >= 0; i--) {
      const b = layout.balls[i];
      if (Math.hypot(x - b.cx, y - b.cy) <= b.r + 4) {
        found = b.order.id;
        break;
      }
    }
    if (found !== hoveredOrderId) setHoveredOrderId(found);
  };

  const handlePointerUp = () => {
    setDraggingGate(null);
  };

  return (
    <div
      ref={wrapRef}
      data-testid="galton-canvas-wrap"
      className="relative h-full w-[calc(100%-var(--side-w,0px))] select-none"
    >
      <canvas
        ref={canvasRef}
        data-testid="galton-canvas"
        aria-label="Galton fraud scoring board"
        className="h-full w-full cursor-pointer touch-none"
        style={{ width: size.width, height: size.height }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
    </div>
  );
}
