import { useMemo, useRef } from 'react';
import type { Market, Point, Stall } from '../types/market';
import { distance, headingVector, pointAlong, turnBetween } from '../utils/geometry';
import { stallFrame } from '../utils/stallSpace';
import type { ShopperPose } from '../hooks/useShopper';
import { COLORS, SIGN_FONT, UI_FONT, categoryEmoji, shade } from './theme';
import { useCanvas } from './useCanvas';

const NEAR_METERS = 14;
const FOLLOW_SPAN = 46; // metres across the screen
const TAP_RADIUS = 26;

interface Props {
  market: Market;
  /** `follow`: around the shopper, heading up. `overview`: the whole route, map up. */
  view: 'follow' | 'overview';
  pose?: ShopperPose;
  path: readonly Point[];
  /** Stalls still to visit, in order. The first is the next target. */
  route: readonly string[];
  done?: readonly string[];
  /** Pixels covered by panels, kept clear of the shopper and the route. */
  inset?: { top: number; bottom: number };
  onTapStall?: (stall: Stall) => void;
  onTapGround?: (point: Point) => void;
  label: string;
  className?: string;
}

interface View {
  scale: number;
  rotation: number;
  center: Point;
  anchor: Point;
}

export function MarketMap({ market, view, pose, path, route, done = [], inset, onTapStall, onTapGround, label, className }: Props) {
  const current = useRef<View | null>(null);
  const spots = useRef<{ stall: Stall; at: Point }[]>([]);
  const { top = 24, bottom = 24 } = inset ?? {};

  const focus = useMemo(() => {
    const stalls = market.stalls.filter((s) => route.includes(s.id));
    const points: Point[] = [...path, ...stalls, ...(pose ? [pose.point] : [])];
    const all = points.length > 1 ? points : market.streets.flatMap((s) => s.points);
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => p.y);
    const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    return { center: { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }, width: box.right - box.left, height: box.bottom - box.top };
  }, [market, path, route, pose]);

  const canvasRef = useCanvas((c, width, height, now) => {
    const isTiny = width < 200; // The radar: markers only.
    const open = Math.max(80, height - top - bottom);
    const goal: View = view === 'follow' && pose
      ? {
          scale: Math.min(width, open) / FOLLOW_SPAN,
          rotation: -90 - pose.heading,
          center: pose.point,
          anchor: { x: width / 2, y: top + open * 0.66 },
        }
      : {
          scale: Math.min((width - 70) / Math.max(20, focus.width), (open - 60) / Math.max(20, focus.height)),
          rotation: 0,
          center: focus.center,
          anchor: { x: width / 2, y: top + open / 2 },
        };
    const v = (current.current ??= goal);
    const ease = (from: number, to: number) => from + (to - from) * 0.18;
    const shown: View = {
      scale: ease(v.scale, goal.scale),
      rotation: v.rotation + turnBetween(v.rotation, goal.rotation) * 0.18,
      center: view === 'follow' && distance(v.center, goal.center) < 3 ? goal.center : { x: ease(v.center.x, goal.center.x), y: ease(v.center.y, goal.center.y) },
      anchor: { x: ease(v.anchor.x, goal.anchor.x), y: ease(v.anchor.y, goal.anchor.y) },
    };
    current.current = shown;

    const { scale, center, anchor } = shown;
    const turn = headingVector(shown.rotation);
    const toScreen = (p: Point): Point => {
      const dx = (p.x - center.x) * scale;
      const dy = (p.y - center.y) * scale;
      return { x: anchor.x + dx * turn.x - dy * turn.y, y: anchor.y + dx * turn.y + dy * turn.x };
    };
    const visible = (p: Point, margin: number) => p.x > -margin && p.y > -margin && p.x < width + margin && p.y < height + margin;
    const trace = (points: readonly Point[]) => {
      c.beginPath();
      for (const [i, p] of points.entries()) {
        const s = toScreen(p);
        if (i === 0) c.moveTo(s.x, s.y);
        else c.lineTo(s.x, s.y);
      }
    };

    c.fillStyle = '#1b2530';
    c.fillRect(0, 0, width, height);
    c.lineJoin = c.lineCap = 'round';
    for (const outline of market.buildings ?? []) {
      trace(outline.map(([x, y]) => ({ x, y })));
      c.closePath();
      c.fillStyle = '#26323f';
      c.fill();
      c.strokeStyle = '#334252';
      c.lineWidth = 1;
      c.stroke();
    }
    for (const [extra, color] of [[1.2, '#10171f'], [0, '#4b5866']] as const) {
      for (const street of market.streets) {
        trace(street.points);
        c.strokeStyle = extra === 0 && street.covered ? '#5b5a63' : color;
        c.lineWidth = Math.max(3, (street.width + extra) * scale);
        c.stroke();
      }
    }

    // Awnings from above, in each stall's own colours.
    for (const stall of market.stalls) {
      if (!visible(toScreen(stall), 60)) continue;
      const { toMap } = stallFrame(stall);
      const half = stall.width / 2;
      const strips = scale > 4 ? 6 : 1;
      for (let i = 0; i < strips; i++) {
        const u1 = -half + (stall.width * i) / strips;
        const u2 = -half + (stall.width * (i + 1)) / strips;
        trace([toMap(u1, -0.4), toMap(u2, -0.4), toMap(u2, stall.depth), toMap(u1, stall.depth)]);
        c.closePath();
        c.fillStyle = i % 2 ? shade(stall.look.signColor, 0.45) : stall.look.signColor;
        c.fill();
      }
    }

    if (scale > 3.2 && !isTiny) {
      c.font = `600 13px ${UI_FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (const street of market.streets) {
        for (let i = 1; i < street.points.length; i++) {
          const a = toScreen(street.points[i - 1]!);
          const b = toScreen(street.points[i]!);
          const length = distance(a, b);
          const text = c.measureText(street.name).width;
          if (length < text + 20) continue;
          for (let at = Math.min(length / 2, 150); at < length - text / 2; at += 300) {
            const x = a.x + ((b.x - a.x) * at) / length;
            const y = a.y + ((b.y - a.y) * at) / length;
            if (!visible({ x, y }, 40)) continue;
            let angle = Math.atan2(b.y - a.y, b.x - a.x);
            if (Math.abs(angle) > Math.PI / 2) angle += Math.PI;
            c.save();
            c.translate(x, y);
            c.rotate(angle);
            c.fillStyle = 'rgba(255,255,255,.72)';
            c.fillText(street.name, 0, 0);
            c.restore();
          }
        }
      }
    }

    if (path.length > 1) {
      trace(path);
      c.strokeStyle = 'rgba(13,20,28,.65)';
      c.lineWidth = view === 'follow' ? 13 : 7;
      c.stroke();
      c.strokeStyle = COLORS.route;
      c.lineWidth = view === 'follow' ? 8 : 4;
      c.stroke();
      if (view === 'follow') {
        c.strokeStyle = 'rgba(13,20,28,.55)';
        c.lineWidth = 2.5;
        for (let m = 1.5 + ((now / 500) % 1) * 3; m < 60; m += 3) {
          const spot = pointAlong(path, m);
          if (!spot || distance(spot.point, path.at(-1)!) < 0.5) break;
          const tip = toScreen(spot.point);
          const d = headingVector(spot.heading + shown.rotation);
          c.beginPath();
          c.moveTo(tip.x - d.x * 4 - d.y * 3, tip.y - d.y * 4 + d.x * 3);
          c.lineTo(tip.x, tip.y);
          c.lineTo(tip.x - d.x * 4 + d.y * 3, tip.y - d.y * 4 - d.x * 3);
          c.stroke();
        }
      }
    }

    // Only the close surroundings stay lit while walking.
    if (view === 'follow') {
      const reach = Math.max(width, height);
      const fog = c.createRadialGradient(anchor.x, anchor.y, reach * 0.3, anchor.x, anchor.y, reach * 0.72);
      fog.addColorStop(0, 'rgba(13,20,28,0)');
      fog.addColorStop(1, 'rgba(13,20,28,.88)');
      c.fillStyle = fog;
      c.fillRect(0, 0, width, height);
    }

    // Markers, most important last so they end up on top.
    spots.current = [];
    const next = route[0];
    const rank = (s: Stall) => (s.id === next ? 3 : route.includes(s.id) ? 2 : done.includes(s.id) ? 1 : 0);
    for (const stall of [...market.stalls].sort((a, b) => rank(a) - rank(b))) {
      const importance = rank(stall);
      const isNear = pose !== undefined && distance(stall, pose.point) < NEAR_METERS;
      let at = toScreen(stallFrame(stall).toMap(0, stall.depth / 2));
      if (importance === 3 && view === 'follow') {
        const margin = isTiny ? 14 : 34;
        // An off-screen target waits at the edge it lies behind.
        at = { x: Math.min(width - margin, Math.max(margin, at.x)), y: Math.min(height - bottom - margin, Math.max(top + margin, at.y)) };
      }
      if (!visible(at, 20)) continue;
      spots.current.push({ stall, at });
      if (importance === 0) {
        if (!isNear || view !== 'follow') continue;
        drawPin(c, at, isTiny ? 5 : 11, COLORS.near, isTiny ? '' : categoryEmoji(stall.category));
        if (isTiny) continue;
        c.font = `400 15px ${SIGN_FONT}`;
        drawLabel(c, stall.name, at.x, at.y + 19, '#d7f5f2');
      } else {
        const color = importance === 3 ? COLORS.target : importance === 2 ? COLORS.other : '#7d8a97';
        const number = view === 'overview' && importance >= 2 ? String(route.indexOf(stall.id) + 1) : importance === 1 ? '✓' : categoryEmoji(stall.category);
        const size = isTiny ? 0.65 : 1;
        const pulse = importance === 3 && view === 'follow' ? 2 * Math.sin(now / 260) : 0;
        drawPin(c, at, size * ((view === 'overview' ? 12 : importance === 3 ? 19 : 15) + pulse), color, number);
        if (view === 'follow' && !isTiny) {
          c.font = `700 ${importance === 3 ? 20 : 17}px ${SIGN_FONT}`;
          drawLabel(c, stall.name, at.x, at.y + 32, color);
        }
      }
    }

    if (pose) {
      const at = toScreen(pose.point);
      c.save();
      c.translate(at.x, at.y);
      c.rotate(((pose.heading + shown.rotation + 90) * Math.PI) / 180);
      const cone = c.createRadialGradient(0, 0, 6, 0, 0, 62);
      cone.addColorStop(0, 'rgba(168,255,53,.45)');
      cone.addColorStop(1, 'rgba(168,255,53,0)');
      c.fillStyle = cone;
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, 62, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
      c.fill();
      c.beginPath();
      c.moveTo(0, -15);
      c.lineTo(11, 12);
      c.lineTo(0, 6);
      c.lineTo(-11, 12);
      c.closePath();
      c.fillStyle = COLORS.route;
      c.strokeStyle = COLORS.ink;
      c.lineWidth = 3;
      c.stroke();
      c.fill();
      c.restore();
    }
  });

  const onClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const tap = { x: event.clientX - box.left, y: event.clientY - box.top };
    const hit = spots.current
      .map((s) => ({ ...s, gap: distance(s.at, tap) }))
      .filter((s) => s.gap < TAP_RADIUS)
      .sort((a, b) => a.gap - b.gap)[0];
    if (hit && onTapStall) return onTapStall(hit.stall);
    const v = current.current;
    if (!v || !onTapGround) return;
    const t = headingVector(-v.rotation);
    const dx = (tap.x - v.anchor.x) / v.scale;
    const dy = (tap.y - v.anchor.y) / v.scale;
    onTapGround({ x: v.center.x + dx * t.x - dy * t.y, y: v.center.y + dx * t.y + dy * t.x });
  };

  return <canvas ref={canvasRef} className={className} role="img" aria-label={label} onClick={onTapStall || onTapGround ? onClick : undefined} />;
}

function drawPin(c: CanvasRenderingContext2D, { x, y }: Point, radius: number, color: string, text: string) {
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.fillStyle = color;
  c.strokeStyle = COLORS.ink;
  c.lineWidth = 3;
  c.stroke();
  c.fill();
  c.fillStyle = COLORS.ink;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = `700 ${Math.round(radius * 1.05)}px ${UI_FONT}`;
  c.fillText(text, x, y + 1);
}

function drawLabel(c: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = 4;
  c.strokeStyle = 'rgba(13,20,28,.85)';
  c.strokeText(text, x, y);
  c.fillStyle = color;
  c.fillText(text, x, y);
}
