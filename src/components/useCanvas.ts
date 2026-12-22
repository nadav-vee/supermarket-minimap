import { useEffect, useRef } from 'react';

export type Paint = (context: CanvasRenderingContext2D, width: number, height: number, now: number) => void;

/** Repaints a canvas every frame it is on screen, at the device's resolution. */
export function useCanvas(paint: Paint) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(paint);
  useEffect(() => {
    latest.current = paint;
  });
  useEffect(() => {
    const canvas = canvasRef.current!;
    const context = canvas.getContext('2d')!;
    let frame = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const { clientWidth: width, clientHeight: height } = canvas;
      if (width === 0 || height === 0) return;
      const scale = Math.min(2, window.devicePixelRatio || 1);
      const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      context.setTransform(scale, 0, 0, scale, 0, 0);
      latest.current(context, width, height, now);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);
  return canvasRef;
}
