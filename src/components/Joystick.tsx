import { useRef, useState, type PointerEvent } from 'react';
import type { Point } from '../types/store';

const REACH = 34;

/** Reports a direction with length 0..1 while held, and null when released. */
export function Joystick({ onChange }: { onChange: (direction: Point | null) => void }) {
  const [knob, setKnob] = useState<Point>({ x: 0, y: 0 });
  const base = useRef<HTMLDivElement>(null);

  const track = (event: PointerEvent) => {
    const box = base.current!.getBoundingClientRect();
    const dx = event.clientX - (box.left + box.width / 2);
    const dy = event.clientY - (box.top + box.height / 2);
    const limit = Math.max(1, Math.hypot(dx, dy) / REACH);
    const next = { x: dx / limit, y: dy / limit };
    setKnob(next);
    onChange({ x: next.x / REACH, y: next.y / REACH });
  };
  const release = () => {
    setKnob({ x: 0, y: 0 });
    onChange(null);
  };

  return (
    <div
      ref={base}
      className="sq-joystick"
      aria-hidden="true"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        track(event);
      }}
      onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && track(event)}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <div className="sq-joystick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}
