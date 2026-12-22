import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { useDeadReckoning } from '../hooks/useDeadReckoning';
import type { Player, ShoppingQuest } from '../hooks/useShoppingQuest';
import { useWalker } from '../hooks/useWalker';
import type { Point } from '../types/store';
import { capitalize, formatDistance, formatPrice } from '../utils/format';
import {
  advanceAlongPath,
  distance,
  headingBetween,
  headingVector,
  moveWithCollisions,
  pathLength,
  sideForApproach,
} from '../utils/geometry';
import { findPath } from '../utils/pathfinding';
import { playSound, type SoundName } from '../utils/sfx';
import { FloorMap } from './FloorMap';
import { ItemCard } from './ItemCard';
import { Joystick } from './Joystick';
import './storeQuest.css';

const STEP_LENGTH = 2;
/** Rough height of the item card, so the map can keep the player visible above it. */
const CARD_HEIGHT = 180;

/** Hooks for real positioning sources: QR scanners, beacons, step counters. */
export interface MinimapHandle {
  /** Puts the player exactly on a node, e.g. after scanning an aisle marker. Returns false if unknown. */
  snapToNode: (nodeId: string) => boolean;
  /** Moves the player by a measured step. `heading` uses floorplan degrees (0 = right, clockwise). */
  applyDeadReckoning: (step: { distance: number; heading: number }) => void;
  getPlayer: () => Player;
}

interface GamifiedMinimapProps {
  quest: ShoppingQuest;
  onNewList: () => void;
  ref?: Ref<MinimapHandle>;
}

export function GamifiedMinimap({ quest, onNewList, ref }: GamifiedMinimapProps) {
  const { store, dispatch, started, finished, targetItem, activePath } = quest;
  const [view, setView] = useState<'follow' | 'overview'>('follow');
  const [isMuted, setIsMuted] = useState(false);
  const walker = useWalker(quest);

  const play = useCallback((sound: SoundName) => !isMuted && playSound(sound), [isMuted]);

  // Several sensor steps can land between renders, so they accumulate here.
  const latestPlayer = useRef(quest.player);
  useEffect(() => {
    latestPlayer.current = quest.player;
  }, [quest.player]);

  const snapToNode = (nodeId: string): boolean => {
    if (!quest.nodes.has(nodeId)) return false;
    walker.stop();
    dispatch({ type: 'snap', nodeId });
    return true;
  };
  const applyDeadReckoning = (step: { distance: number; heading: number }) => {
    walker.stop();
    const from = latestPlayer.current;
    const direction = headingVector(step.heading);
    const to = moveWithCollisions(store, from, {
      x: direction.x * step.distance,
      y: direction.y * step.distance,
    });
    latestPlayer.current = { ...to, heading: step.heading };
    dispatch({ type: 'move', to, heading: step.heading, travelled: distance(from, to) });
    dispatch({ type: 'replan' });
  };
  useImperativeHandle(ref, () => ({ snapToNode, applyDeadReckoning, getPlayer: () => latestPlayer.current }));

  const { metersPerUnit = 1, upBearing = 0 } = store.metadata;
  const sensors = useDeadReckoning(({ meters, bearing }) =>
    applyDeadReckoning({ distance: meters / metersPerUnit, heading: (270 + bearing - upBearing + 360) % 360 }),
  );
  const sensorsOn = started && !finished && sensors.status === 'on';

  // While walking a route, only the target pops up; passing other shelves would make the card flicker.
  const candidate = quest.itemInReach;
  const cardItem = candidate && (candidate === targetItem || !walker.isWalking) ? candidate : null;
  const cardId = cardItem?.product.id;
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cardId) play('arrive');
    // The card took keyboard focus and is now gone; hand it back to the map.
    else if (document.activeElement === document.body) frame.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmuting must not replay the cue
  }, [cardId]);
  useEffect(() => {
    if (finished) play('finish');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  const goTo = (point: Point) => {
    const path = findPath(store, quest.player, point);
    if (path) walker.walk(path, { offRoute: true });
  };
  const step = () => {
    const { remaining } = advanceAlongPath(activePath, STEP_LENGTH);
    walker.walk(pathUpTo(activePath, remaining), { offRoute: false });
  };

  const anchors = store.graph.nodes.filter((n) => n.anchor);
  const canSteer = started && !finished;

  return (
    <div className="sq-minimap">
      {started && !finished && <QuestHud quest={quest} />}
      <div
        ref={frame}
        className="sq-map-frame"
        tabIndex={canSteer ? 0 : undefined}
        role={canSteer ? 'application' : undefined}
        aria-label={canSteer ? 'Store map. Use the arrow keys to walk.' : undefined}
        onKeyDown={(e) => {
          if (canSteer && e.target === e.currentTarget && walker.handleKey(e.code, true)) e.preventDefault();
        }}
        onKeyUp={(e) => walker.handleKey(e.code, false)}
        onBlur={(e) => e.target === e.currentTarget && walker.stop()}
      >
        <FloorMap
          quest={quest}
          view={started ? view : 'overview'}
          coveredBottom={cardItem ? CARD_HEIGHT : 0}
          onPickPoint={canSteer ? goTo : undefined}
        />
        {started && (
          <div className="sq-map-tools">
            <button className="sq-chip" onClick={() => setView(view === 'follow' ? 'overview' : 'follow')}>
              {view === 'follow' ? 'Show whole store' : 'Follow me'}
            </button>
            <button className="sq-chip" aria-pressed={isMuted} onClick={() => setIsMuted(!isMuted)}>
              {isMuted ? 'Sound off' : 'Sound on'}
            </button>
          </div>
        )}
        {canSteer && !cardItem && <Joystick onChange={walker.steer} />}
        {canSteer && cardItem && (
          <ItemCard
            key={`${cardItem.product.id}/${cardItem.location.nodeId}`}
            quest={quest}
            item={cardItem}
            play={play}
          />
        )}
        {finished && <Receipt quest={quest} onNewList={onNewList} />}
      </div>

      {canSteer && (
        <div className="sq-controls">
          <button
            className="sq-button sq-button-primary"
            disabled={walker.isWalking || activePath.length < 2}
            onClick={() => walker.walk(activePath, { offRoute: false })}
          >
            {targetItem ? 'Walk to next item' : 'Walk to checkout'}
          </button>
          <button className="sq-button" disabled={walker.isWalking || activePath.length < 2} onClick={step}>
            Take a step
          </button>
          {anchors.length > 0 && (
            <label className="sq-select">
              <span>I’m at marker</span>
              <select value="" onChange={(e) => snapToNode(e.target.value)}>
                <option value="" disabled>
                  Choose
                </option>
                {anchors.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.anchor}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="sq-button sq-button-quiet" aria-pressed={sensorsOn} onClick={() => void sensors.toggle()}>
            {sensorsOn ? 'Stop phone sensors' : 'Use phone sensors'}
          </button>
          {sensors.status === 'denied' && (
            <p role="status">Motion access is blocked. Allow it in your browser settings, then try again.</p>
          )}
          {sensors.status === 'unsupported' && (
            <p role="status">This device has no motion sensors. Tap the map to move instead.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** The part of `path` before `remaining`, ending where `remaining` begins. */
function pathUpTo(path: readonly Point[], remaining: readonly Point[]): Point[] {
  return [...path.slice(0, path.length - remaining.length + 1), remaining[0]!];
}

function QuestHud({ quest }: { quest: ShoppingQuest }) {
  const { store, items, targetItem, activePath, nodes, plan } = quest;
  const total = items.filter((i) => !i.replacedBy).length;
  const collected = items.filter((i) => i.status === 'collected').length;
  const skipped = items.filter((i) => i.status === 'skipped' && !i.replacedBy).length;
  const node = nodes.get(targetItem?.location.nodeId ?? plan.checkoutNodeId ?? '');
  const lastLeg = activePath.slice(-2);
  const approach = lastLeg.length === 2 ? headingBetween(lastLeg[0]!, lastLeg[1]!) : quest.player.heading;

  let hint = node?.aisle ?? '';
  if (targetItem && node) {
    const place = node.aisle ?? targetItem.product.category;
    hint = `${place} - ${capitalize(sideForApproach(targetItem.location, node, approach))}`;
  }
  return (
    <header className="sq-hud">
      <div className="sq-hud-target" aria-live="polite">
        {targetItem && <img src={targetItem.product.imageUrl} alt="" width={44} height={44} />}
        <div>
          <h2>{targetItem ? targetItem.product.name : 'Head to the checkout'}</h2>
          <p>{hint}</p>
        </div>
      </div>
      <p className="sq-hud-distance">{formatDistance(store, pathLength(activePath))}</p>
      <div className="sq-hud-progress">
        <progress value={collected} max={total} aria-label="Items collected" />
        <p>
          {collected}/{total} Items Collected
          {skipped > 0 && `, ${skipped} skipped`}
        </p>
      </div>
    </header>
  );
}

function Receipt({ quest, onNewList }: { quest: ShoppingQuest; onNewList: () => void }) {
  const { store, items, walked } = quest;
  const collected = items.filter((i) => i.status === 'collected');
  const skipped = items.filter((i) => i.status === 'skipped' && !i.replacedBy);
  const total = collected.reduce((sum, i) => sum + (i.product.price ?? 0), 0);
  return (
    <div className="sq-receipt-backdrop">
      <section className="sq-receipt" aria-labelledby="sq-receipt-title">
        <h2 id="sq-receipt-title">{skipped.length === 0 ? 'You got everything' : 'Quest complete'}</h2>
        <p>
          {store.metadata.name}, {formatDistance(store, walked)} walked
        </p>
        <ul>
          {collected.map((i) => (
            <li key={i.product.id}>
              <span>{i.product.name}</span>
              <span>{formatPrice(store, i.product.price)}</span>
            </li>
          ))}
          {skipped.map((i) => (
            <li key={i.product.id} className="sq-receipt-skipped">
              <span>{i.product.name}</span>
              <span>Skipped</span>
            </li>
          ))}
        </ul>
        <p className="sq-receipt-total">
          <span>Total</span>
          <span>{formatPrice(store, total)}</span>
        </p>
        <button className="sq-button sq-button-primary" onClick={onNewList}>
          Start a new list
        </button>
      </section>
    </div>
  );
}
