import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Heading, Market, Point } from '../types/market';
import { distance, headingBetween, lerp, move, pathLength, pointAlong, turnBetween } from '../utils/geometry';
import { findPath, snapToWalkable } from '../utils/routing';
import { requestSensorPermission, useSensors } from './useSensors';

export interface ShopperPose {
  point: Point;
  heading: Heading;
  /** Camera tilt, degrees above the horizon. */
  pitch: number;
}

export type Tracking = 'demo' | 'live';

const NO_PATH: Point[] = [];
const DEMO_SPEED = 4.5; // m/s: brisk, so a demo does not drag
const DEMO_PITCH = -8;
const GPS_MAX_ERROR = 35;
/** Further than this from the market, the shopper is not there. */
const FAR_AWAY_METERS = 250;

/** Metres east and south of the map's anchor, turned onto the map. */
export function gpsToMap(geo: NonNullable<Market['metadata']['geo']>, upBearing: number, lat: number, lon: number): Point {
  const east = (lon - geo.lon) * 111_320 * Math.cos((geo.lat * Math.PI) / 180);
  const south = (geo.lat - lat) * 110_950;
  const up = (upBearing * Math.PI) / 180;
  return {
    x: geo.x + east * Math.cos(up) + south * Math.sin(up),
    y: geo.y - east * Math.sin(up) + south * Math.cos(up),
  };
}

/**
 * Where the shopper is and which way they face. In the demo they walk the path; live, steps
 * and compass move them and GPS corrects the drift. Either way they stay on walkable ground.
 */
export function useShopper(
  market: Market,
  start: { point: Point; heading: Heading },
  /** Where to walk, and what to face once there. */
  goal: { stand: Point; spot: Point } | null,
  /** Shops that may be entered now. */
  openStalls: readonly string[],
) {
  const [pose, setPose] = useState<ShopperPose>({ ...start, pitch: DEMO_PITCH });
  const [tracking, setTracking] = useState<Tracking>('demo');
  const [isWalking, setIsWalking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** Unsnapped estimate, so small sideways steps add up instead of being lost. */
  const estimate = useRef(start.point);
  const path = useMemo(() => (goal && findPath(market, pose.point, goal.stand)) ?? NO_PATH, [market, pose.point, goal]);
  const latest = useRef({ path, goal, openStalls, pose });
  useEffect(() => {
    latest.current = { path, goal, openStalls, pose };
  });

  const settle = useCallback((point: Point) => {
    const snapped = snapToWalkable(market, point, latest.current.openStalls);
    estimate.current = snapped ? lerp(point, snapped.point, 0.3) : point;
    setPose((p) => ({ ...p, point: snapped?.point ?? point }));
  }, [market]);

  const setHere = useCallback((point: Point) => {
    estimate.current = point;
    settle(point);
  }, [settle]);

  useSensors(tracking === 'live', {
    onStep: (meters) => settle(move(estimate.current, latest.current.pose.heading, meters)),
    onTurn: ({ bearing, pitch }) =>
      setPose((p) => {
        const heading = p.heading + turnBetween(p.heading, bearing - market.metadata.upBearing - 90) * 0.25;
        return { ...p, heading, pitch: p.pitch + (Math.max(-75, Math.min(45, pitch)) - p.pitch) * 0.25 };
      }),
  });

  const { geo, upBearing, width, height } = market.metadata;
  useEffect(() => {
    if (tracking !== 'live' || !geo || !('geolocation' in navigator)) return;
    let hasFix = false;
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (coords.accuracy > GPS_MAX_ERROR) return;
        const fix = gpsToMap(geo, upBearing, coords.latitude, coords.longitude);
        const outside = Math.hypot(Math.max(0, -fix.x, fix.x - width), Math.max(0, -fix.y, fix.y - height));
        if (outside > FAR_AWAY_METERS) {
          setMessage(`לפי ה-GPS אתם לא ב${market.metadata.name}, אז עברנו להדגמה.`);
          return setTracking('demo');
        }
        const error = distance(estimate.current, fix);
        // Steps are finer than GPS between narrow alleys: only correct what GPS can be sure about.
        if (!hasFix || error > 60) setHere(fix);
        else if (error > Math.max(coords.accuracy, 12)) setHere(lerp(estimate.current, fix, 0.5));
        hasFix = true;
      },
      () => {
        // Signal comes and goes under the market roofs; only a shopper with no fix at all needs to act.
        if (!hasFix) setMessage('אין קליטת GPS. סמנו במפה איפה אתם, והצעדים ימשיכו משם.');
      },
      { enableHighAccuracy: true, maximumAge: 2000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [tracking, geo, upBearing, width, height, market, setHere]);

  const setMode = useCallback(async (mode: Tracking) => {
    setIsWalking(false);
    if (mode === 'demo') {
      setPose((p) => ({ ...p, pitch: DEMO_PITCH }));
      return setTracking('demo');
    }
    const answer = await requestSensorPermission();
    if (answer !== 'on') {
      return setMessage(answer === 'denied' ? 'לא ניתנה גישה לחיישני התנועה, אז נשארנו בהדגמה.' : 'במכשיר הזה אין חיישני תנועה, אז נשארנו בהדגמה.');
    }
    setMessage(null);
    setTracking('live');
  }, []);

  // Demo walk. It turns smoothly into bends and ends facing the product.
  useEffect(() => {
    if (tracking !== 'demo' || !isWalking) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const seconds = Math.min(0.1, (now - last) / 1000);
      last = now;
      const { path: way, goal: target, pose: current } = latest.current;
      const left = pathLength(way);
      const next = pointAlong(way, Math.min(left, DEMO_SPEED * seconds));
      const point = next && left > 0.05 ? next.point : current.point;
      const aim = left > 0.3
        ? headingBetween(point, pointAlong(way, Math.min(left, 2.2))!.point)
        : target && distance(target.spot, point) > 0.05 ? headingBetween(point, target.spot) : current.heading;
      const turn = turnBetween(current.heading, aim);
      const step = Math.sign(turn) * Math.min(Math.abs(turn), 170 * seconds);
      estimate.current = point;
      // Committed at once: the next frame continues from this position.
      flushSync(() => setPose((p) => ({ ...p, point, heading: p.heading + step })));
      if (left <= 0.3 && Math.abs(turn) < 1) return setIsWalking(false);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [tracking, isWalking]);

  /** Drag to look around in the demo. */
  const look = useCallback((yaw: number, pitch: number) => {
    setIsWalking(false);
    setPose((p) => ({ ...p, heading: p.heading + yaw, pitch: Math.max(-50, Math.min(35, p.pitch + pitch)) }));
  }, []);

  return {
    pose, path, tracking, isWalking, message,
    setIsWalking, setHere, setMode, look,
    dismissMessage: () => setMessage(null),
  };
}

