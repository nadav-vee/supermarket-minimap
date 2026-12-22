import { useCallback, useEffect, useRef, useState } from 'react';
import type { Point } from '../types/store';
import { advanceAlongPath, distance, headingBetween, moveWithCollisions } from '../utils/geometry';
import type { ShoppingQuest } from './useShoppingQuest';

const KEYS: Record<string, Point> = {
  ArrowUp: { x: 0, y: -1 }, KeyW: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 }, KeyS: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 }, KeyA: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 }, KeyD: { x: 1, y: 0 },
};

/**
 * Simulated walking. A path (walk-to-item, click-to-move) and free steering (joystick, keys)
 * share one animation loop; steering always takes over from a path.
 */
export function useWalker(quest: ShoppingQuest) {
  const { store, dispatch } = quest;
  const [isWalking, setIsWalking] = useState(false);
  const path = useRef<Point[] | null>(null);
  const replanOnArrival = useRef(false);
  const steering = useRef<Point | null>(null);
  const pressedKeys = useRef(new Set<string>());
  const position = useRef<Point>(quest.player);
  useEffect(() => {
    position.current = quest.player;
  }, [quest.player]);

  // Bigger stores get a faster stride so a simulated trip stays short.
  const speed = Math.max(5, store.metadata.floorplanDimensions.width / 6);

  useEffect(() => {
    if (!isWalking) return;
    let frame = 0;
    let previous = performance.now();
    const tick = (now: number) => {
      const amount = speed * Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      const direction = steering.current;
      if (direction) {
        const from = position.current;
        const to = moveWithCollisions(store, from, { x: direction.x * amount, y: direction.y * amount });
        const travelled = distance(from, to);
        position.current = to;
        dispatch({ type: 'move', to, heading: headingBetween({ x: 0, y: 0 }, direction), travelled });
      } else if (path.current) {
        const step = advanceAlongPath(path.current, amount);
        position.current = step.position;
        path.current = step.remaining.length > 1 ? step.remaining : null;
        dispatch({ type: 'move', to: step.position, heading: step.heading, travelled: step.travelled });
      }
      if (!steering.current && !path.current) {
        if (replanOnArrival.current) dispatch({ type: 'replan' });
        replanOnArrival.current = false;
        setIsWalking(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isWalking, dispatch, speed, store]);

  const stop = useCallback(() => {
    path.current = null;
    steering.current = null;
    pressedKeys.current.clear();
  }, []);

  /** `offRoute` recalculates the visiting order on arrival; following the route does not need it. */
  const walk = useCallback((next: Point[], { offRoute }: { offRoute: boolean }) => {
    if (next.length < 2) return;
    steering.current = null;
    path.current = next;
    replanOnArrival.current ||= offRoute;
    setIsWalking(true);
  }, []);

  const steer = useCallback((direction: Point | null) => {
    path.current = null;
    steering.current = direction;
    replanOnArrival.current = true;
    if (direction) setIsWalking(true);
  }, []);

  const steerWithKeys = () => {
    let x = 0;
    let y = 0;
    for (const code of pressedKeys.current) {
      x += KEYS[code]!.x;
      y += KEYS[code]!.y;
    }
    const length = Math.hypot(x, y);
    steer(length === 0 ? null : { x: x / length, y: y / length });
  };
  /** Returns true when the key is a movement key. */
  const handleKey = (code: string, down: boolean): boolean => {
    if (!(code in KEYS)) return false;
    if (down) pressedKeys.current.add(code);
    else if (!pressedKeys.current.delete(code)) return true;
    steerWithKeys();
    return true;
  };

  return { isWalking, walk, steer, stop, handleKey };
}
