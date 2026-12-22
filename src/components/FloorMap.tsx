import { memo, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { QuestItem, ShoppingQuest } from '../hooks/useShoppingQuest';
import type { Point, StoreLayout } from '../types/store';
import { shelfDirection } from '../utils/geometry';
import { categoryColors } from './categoryColors';

/** Pixels per grid unit when following the player: big enough to read shelf labels on a phone. */
const FOLLOW_SCALE = 26;
const MIN_LABEL_PX = 8;

interface FloorMapProps {
  quest: ShoppingQuest;
  view: 'follow' | 'overview';
  /** Pixels at the bottom covered by other UI; the player is centred in what is left. */
  coveredBottom?: number;
  onPickPoint?: (point: Point) => void;
}

const toPolyline = (path: readonly Point[]) => path.map((p) => `${p.x},${p.y}`).join(' ');

export function FloorMap({ quest, view, coveredBottom = 0, onPickPoint }: FloorMapProps) {
  const { store, player, items, plan, activePath, laterPaths, targetItem, pending } = quest;
  const { width, height } = store.metadata.floorplanDimensions;
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(svgRef.current!);
    return () => observer.disconnect();
  }, []);

  const fitScale = Math.min(size.width / width, size.height / height) || 1;
  const scale = view === 'overview' ? fitScale : Math.max(fitScale, FOLLOW_SCALE);
  const viewWidth = (size.width || width) / scale;
  const viewHeight = (size.height || height) / scale;
  // Centre the whole floor if it fits, otherwise the player.
  const origin = (center: number, visible: number, total: number, covered = 0) =>
    visible >= total ? (total - visible) / 2 : center - (visible - covered) / 2;
  const viewBox = [
    origin(player.x, viewWidth, width),
    origin(player.y, viewHeight, height, coveredBottom / scale),
    viewWidth,
    viewHeight,
  ].join(' ');

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix || !onPickPoint) return;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    onPickPoint({ x, y });
  };

  const stopNumbers = new Map(plan.stops.map((stop, i) => [stop.nodeId, i + 1]));
  const pins = groupPins(items.filter((i) => i.status === 'pending' && stopNumbers.has(i.location.nodeId)));
  const checkout = plan.checkoutNodeId ? quest.nodes.get(plan.checkoutNodeId) : undefined;
  const showRoute = items.length > 0;

  return (
    <svg
      ref={svgRef}
      className="sq-floor"
      viewBox={viewBox}
      onPointerUp={handlePointerUp}
      role="img"
      aria-label={`Map of ${store.metadata.name}`}
      data-interactive={onPickPoint ? '' : undefined}
    >
      <Fixtures store={store} scale={Math.round(scale)} />

      {showRoute && (
        <g className="sq-route">
          {laterPaths.map((path, i) => (
            <polyline key={i} className="sq-route-later" points={toPolyline(path)} />
          ))}
          <polyline className="sq-route-glow" points={toPolyline(activePath)} />
          <polyline className="sq-route-core" points={toPolyline(activePath)} />
          <polyline className="sq-route-dash" points={toPolyline(activePath)} />
        </g>
      )}

      {showRoute && checkout && (
        <Marker at={checkout} active={quest.started && pending.length === 0}>
          <circle r={0.75} className="sq-finish" />
          <path d="M-.28-.42V.46M-.28-.4H.4L.2-.14.4.12H-.28" className="sq-finish-flag" />
        </Marker>
      )}

      {pins.map((group) => {
        const first = group[0]!;
        const node = quest.nodes.get(first.location.nodeId)!;
        const direction = shelfDirection(first.location, node);
        const active = group.some((i) => i === targetItem);
        return (
          <Marker
            key={`${first.location.nodeId}-${first.location.side}`}
            at={{ x: node.x + direction.x * 1.15, y: node.y + direction.y * 1.15 }}
            active={active}
          >
            <circle r={0.8} className="sq-coin" />
            <circle r={0.64} className="sq-coin-face" />
            <image href={first.product.imageUrl} x={-0.5} y={-0.5} width={1} height={1} />
            <circle cx={0.62} cy={-0.62} r={0.42} className="sq-coin-badge" />
            <text x={0.62} y={-0.62} className="sq-coin-number">
              {stopNumbers.get(first.location.nodeId)}
            </text>
          </Marker>
        );
      })}

      <g transform={`translate(${player.x} ${player.y}) rotate(${player.heading})`} className="sq-player">
        <path d="M0 0 2.3-1.15A2.6 2.6 0 0 1 2.3 1.15Z" className="sq-player-cone" />
        <circle r={0.55} className="sq-player-body" />
        <path d="M.34 0-.2-.27-.07 0-.2.27Z" className="sq-player-arrow" />
      </g>
    </svg>
  );
}

function Marker({ at, active, children }: { at: Point; active: boolean; children: ReactNode }) {
  return (
    <g transform={`translate(${at.x} ${at.y})`}>
      {active && <circle r={0.8} className="sq-pulse" />}
      <g className={active ? 'sq-marker sq-marker-active' : 'sq-marker'}>{children}</g>
    </g>
  );
}

/** One coin per shelf spot, however many listed items are there. */
function groupPins(items: QuestItem[]): QuestItem[][] {
  const groups = new Map<string, QuestItem[]>();
  for (const item of items) {
    const key = `${item.location.nodeId}/${item.location.side}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()];
}

const Fixtures = memo(function Fixtures({ store, scale }: { store: StoreLayout; scale: number }) {
  const { width, height } = store.metadata.floorplanDimensions;
  const colors = useMemo(() => categoryColors(store), [store]);
  return (
    <>
      <defs>
        <pattern id="sq-tiles" width={2} height={2} patternUnits="userSpaceOnUse">
          <rect width={2} height={2} className="sq-tile" />
          <path d="M0 0H1V1H0ZM1 1H2V2H1Z" className="sq-tile-alt" />
        </pattern>
      </defs>
      <rect x={-0.3} y={-0.3} width={width + 0.6} height={height + 0.6} rx={0.5} className="sq-wall" />
      <rect width={width} height={height} rx={0.25} fill="url(#sq-tiles)" />
      {store.shelves.map((shelf) => (
        <g key={shelf.id}>
          <rect {...rect(shelf, 0.22)} className="sq-shelf-shadow" />
          <rect {...rect(shelf, 0)} fill={colors.get(shelf.category)} />
          <ShelfLabel shelf={shelf} scale={scale} />
        </g>
      ))}
      {store.graph.nodes
        .filter((n) => n.type === 'entrance')
        .map((n) => (
          <rect key={n.id} x={n.x - 1} y={n.y - 0.25} width={2} height={0.5} rx={0.15} className="sq-doormat" />
        ))}
    </>
  );
});

function rect(shelf: StoreLayout['shelves'][number], drop: number) {
  return { x: shelf.x, y: shelf.y + drop, width: shelf.width, height: shelf.height, rx: 0.14 };
}

function ShelfLabel({ shelf, scale }: { shelf: StoreLayout['shelves'][number]; scale: number }) {
  const vertical = shelf.height > shelf.width;
  const length = Math.max(shelf.width, shelf.height);
  const thickness = Math.min(shelf.width, shelf.height);
  const words = shelf.label.split(' ');
  // Use one line if it fits; deep shelves can also stack one word per line.
  const [lines, fontSize] = [[shelf.label], words]
    .map((candidate): [string[], number] => {
      const longest = Math.max(...candidate.map((line) => line.length));
      const size = Math.min((thickness * 0.72) / candidate.length, 14 / scale, length / (longest * 0.62));
      return [candidate, size];
    })
    .reduce((best, next) => (next[1] > best[1] ? next : best));
  if (fontSize * scale < MIN_LABEL_PX) return null;
  const x = shelf.x + shelf.width / 2;
  const y = shelf.y + shelf.height / 2;
  return (
    <text
      fontSize={fontSize}
      className="sq-shelf-label"
      transform={vertical ? `rotate(-90 ${x} ${y})` : undefined}
    >
      {lines.map((line, i) => (
        <tspan key={i} x={x} y={y + (i - (lines.length - 1) / 2) * fontSize * 1.15}>
          {line}
        </tspan>
      ))}
    </text>
  );
}
