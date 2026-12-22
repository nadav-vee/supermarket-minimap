import { useCallback, useEffect, useRef, useState } from 'react';

const STEP_LENGTH_METERS = 0.7;
const STEP_THRESHOLD = 1.3; // m/s^2 above the running average
const MIN_STEP_INTERVAL_MS = 320;

export type SensorStatus = 'off' | 'on' | 'denied' | 'unsupported';

interface CompassEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

/** iOS only hands out sensor data after an explicit, tap-triggered permission request. */
async function requestPermission(eventClass: unknown): Promise<boolean> {
  const request = (eventClass as { requestPermission?: () => Promise<string> }).requestPermission;
  return request ? (await request.call(eventClass)) === 'granted' : true;
}

/**
 * Pedestrian dead reckoning: counts steps from the accelerometer and takes the direction
 * from the compass. It drifts, so shoppers should recalibrate at aisle markers.
 */
export function useDeadReckoning(onStep: (step: { meters: number; bearing: number }) => void) {
  const [status, setStatus] = useState<SensorStatus>('off');
  const latestOnStep = useRef(onStep);
  useEffect(() => {
    latestOnStep.current = onStep;
  });

  const toggle = useCallback(async () => {
    if (status === 'on') return setStatus('off');
    if (typeof DeviceMotionEvent === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      return setStatus('unsupported');
    }
    try {
      const granted =
        (await requestPermission(DeviceMotionEvent)) && (await requestPermission(DeviceOrientationEvent));
      setStatus(granted ? 'on' : 'denied');
    } catch {
      setStatus('denied');
    }
  }, [status]);

  useEffect(() => {
    if (status !== 'on') return;
    let bearing: number | null = null;
    let average = 9.81;
    let aboveThreshold = false;
    let lastStepAt = 0;

    const onOrientation = (event: CompassEvent) => {
      if (event.webkitCompassHeading !== undefined) bearing = event.webkitCompassHeading;
      else if (event.absolute && event.alpha !== null) bearing = (360 - event.alpha) % 360;
    };
    const onMotion = ({ accelerationIncludingGravity: a, timeStamp }: DeviceMotionEvent) => {
      if (!a || a.x === null || a.y === null || a.z === null) return;
      const magnitude = Math.hypot(a.x, a.y, a.z);
      average += (magnitude - average) * 0.05;
      const above = magnitude - average > STEP_THRESHOLD;
      const isStep = above && !aboveThreshold && timeStamp - lastStepAt > MIN_STEP_INTERVAL_MS;
      aboveThreshold = above;
      if (!isStep || bearing === null) return;
      lastStepAt = timeStamp;
      latestOnStep.current({ meters: STEP_LENGTH_METERS, bearing });
    };

    // Chrome only reports a true compass bearing on the "absolute" variant.
    const orientationEvent =
      'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(orientationEvent, onOrientation as EventListener);
    window.addEventListener('devicemotion', onMotion);
    return () => {
      window.removeEventListener(orientationEvent, onOrientation as EventListener);
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [status]);

  return { status, toggle };
}
