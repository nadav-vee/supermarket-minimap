import { useEffect, useRef } from 'react';

const STEP_LENGTH_METERS = 0.65;
const STEP_THRESHOLD = 1.3; // m/s^2 above the running average
const MIN_STEP_INTERVAL_MS = 320;

interface CompassEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

export interface CameraDirection {
  /** Compass bearing the back camera points to. */
  bearing: number;
  /** Degrees above the horizon. */
  pitch: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;

/** Direction of the back camera from the W3C orientation angles; falls back to the phone's top edge when it lies flat. */
export function cameraDirection(alpha: number, beta: number, gamma: number): CameraDirection {
  const [a, b, g] = [rad(alpha), rad(beta), rad(gamma)];
  const pitch = deg(Math.asin(Math.max(-1, Math.min(1, -Math.cos(b) * Math.cos(g)))));
  if (pitch < -55) return { bearing: (360 - alpha) % 360, pitch };
  const east = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const north = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  return { bearing: (deg(Math.atan2(east, north)) + 360) % 360, pitch };
}

/** iOS only hands out sensor data after an explicit, tap-triggered permission request. */
export async function requestSensorPermission(): Promise<'on' | 'denied' | 'unsupported'> {
  if (typeof DeviceMotionEvent === 'undefined' || typeof DeviceOrientationEvent === 'undefined') return 'unsupported';
  try {
    const answers = await Promise.all(
      [DeviceMotionEvent, DeviceOrientationEvent].map((e) => {
        const ask = (e as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
        return ask ? ask.call(e) : 'granted';
      }),
    );
    return answers.every((x) => x === 'granted') ? 'on' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Steps from the accelerometer and camera direction from the compass, while `active`. */
export function useSensors(
  active: boolean,
  handlers: { onStep: (meters: number) => void; onTurn: (direction: CameraDirection) => void },
): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    if (!active) return;
    let average = 9.81;
    let aboveThreshold = false;
    let lastStepAt = 0;
    /** iOS measures alpha from an arbitrary start; this turns it into a true bearing. */
    let offset: number | null = null;

    const onOrientation = (event: CompassEvent) => {
      const { alpha, beta, gamma, webkitCompassHeading: compass } = event;
      if (alpha === null || beta === null || gamma === null) return;
      if (compass !== undefined) {
        const measured = compass - (360 - alpha);
        if (offset === null) offset = measured;
        // The iOS compass is unreliable while the phone is upright.
        else if (Math.abs(beta) < 60) offset += (((measured - offset) % 360) + 540) % 360 * 0.05 - 9;
      } else if (!event.absolute) return;
      const direction = cameraDirection(alpha, beta, gamma);
      latest.current.onTurn({ ...direction, bearing: (((direction.bearing + (offset ?? 0)) % 360) + 360) % 360 });
    };
    const onMotion = ({ accelerationIncludingGravity: a, timeStamp }: DeviceMotionEvent) => {
      if (!a || a.x === null || a.y === null || a.z === null) return;
      const magnitude = Math.hypot(a.x, a.y, a.z);
      average += (magnitude - average) * 0.05;
      const above = magnitude - average > STEP_THRESHOLD;
      const isStep = above && !aboveThreshold && timeStamp - lastStepAt > MIN_STEP_INTERVAL_MS;
      aboveThreshold = above;
      if (!isStep) return;
      lastStepAt = timeStamp;
      latest.current.onStep(STEP_LENGTH_METERS);
    };

    // Chrome only reports a true compass bearing on the "absolute" variant.
    const orientation = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(orientation, onOrientation as EventListener);
    window.addEventListener('devicemotion', onMotion);
    return () => {
      window.removeEventListener(orientation, onOrientation as EventListener);
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [active]);
}
