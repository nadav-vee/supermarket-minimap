import { useEffect, useMemo, useRef, useState } from 'react';
import type { Market, Point } from '../types/market';
import type { ShopperPose } from '../hooks/useShopper';
import type { TripTarget } from '../hooks/useTrip';
import { Camera, type Point3 } from '../utils/camera';
import { distance, headingBetween, pathLength, turnBetween } from '../utils/geometry';
import { formatMeters } from '../utils/format';
import { neighborsOf, stallFrame } from '../utils/stallSpace';
import { drawFloorGuide, drawFrame, drawScene, drawTag, isInside } from './drawScene';
import { COLORS } from './theme';
import { useCanvas } from './useCanvas';

interface Props {
  market: Market;
  pose: ShopperPose;
  path: readonly Point[];
  target: TripTarget;
  /** Show the real camera picture instead of the drawn market. */
  useDeviceCamera: boolean;
  /** Height covered by panels at the top, kept clear of name tags. */
  topInset: number;
  onCameraProblem: (message: string) => void;
  onLook?: (yaw: number, pitch: number) => void;
}

/** Within this distance the product itself is framed; further away, the stall front. */
const PRODUCT_RANGE = 5;
const SIDE_TEXT = { right: 'מימין ליעד', left: 'משמאל ליעד', opposite: 'מול היעד' } as const;

export function ArView({ market, pose, path, target, useDeviceCamera, topInset, onCameraProblem, onLook }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasPicture, setHasPicture] = useState(false);
  const products = useMemo(() => new Map(market.products.map((p) => [p.id, p])), [market]);
  const neighbors = useMemo(() => neighborsOf(market, target.stall), [market, target.stall]);
  const reportProblem = useRef(onCameraProblem);
  useEffect(() => {
    reportProblem.current = onCameraProblem;
  });

  useEffect(() => {
    if (!useDeviceCamera) return;
    let stream: MediaStream | undefined;
    let isGone = false;
    const video = videoRef.current!;
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
        if (isGone) return stream.getTracks().forEach((t) => t.stop());
        video.srcObject = stream;
        await video.play();
        setHasPicture(true);
      } catch {
        if (!isGone) reportProblem.current('אין גישה למצלמה, אז מוצגת הדמיה של השוק.');
      }
    })();
    return () => {
      isGone = true;
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      setHasPicture(false);
    };
  }, [useDeviceCamera]);

  const canvasRef = useCanvas((c, width, height, now) => {
    const camera = new Camera(pose.point, pose.heading, pose.pitch, width, height);
    c.clearRect(0, 0, width, height);
    if (hasPicture) {
      c.fillStyle = 'rgba(13,20,28,.18)';
      c.fillRect(0, 0, width, height);
    } else {
      drawScene(c, camera, market, products);
      const shadow = c.createLinearGradient(0, 0, 0, height);
      shadow.addColorStop(0, 'rgba(13,20,28,.5)');
      shadow.addColorStop(0.3, 'rgba(13,20,28,.12)');
      shadow.addColorStop(1, 'rgba(13,20,28,.35)');
      c.fillStyle = shadow;
      c.fillRect(0, 0, width, height);
    }

    const { stall, spot } = target;
    const frame = stallFrame(stall);
    const inside = isInside(stall, pose.point);
    const gap = distance(pose.point, stall);
    const length = pathLength(path);
    const { u, v } = frame.toStall(spot);
    const goesInside = frame.toStall(target.stand).v > 0;
    drawFloorGuide(c, camera, path, length, goesInside ? frame.toMap(u * 0.8, v) : frame.toMap(u, -0.12), now, COLORS);

    if (!inside && gap > 3) {
      for (const { stall: other, side } of neighbors) {
        const above = camera.project([other.x, other.y, 3.3]);
        if (above && distance(other, pose.point) < 25 && above.x > 0 && above.x < width) {
          drawTag(c, above.x, Math.max(topInset + 46, above.y), other.name, SIDE_TEXT[side], COLORS.near);
        }
      }
    }
    const p3 = (across: number, inward: number, z: number): Point3 => {
      const p = frame.toMap(across, inward);
      return [p.x, p.y, z];
    };
    const isProduct = inside || gap < PRODUCT_RANGE;
    const half = isProduct ? 0.26 : stall.width / 2;
    const [low, high] = isProduct ? [spot.height - 0.24, spot.height + 0.3] : [0.05, 3.15];
    const alongWall = isProduct && target.offer.placement.type === 'shelf' && target.offer.placement.side !== 'back';
    const corners = alongWall
      ? [p3(u, v - half, low), p3(u, v + half, low), p3(u, v - half, high), p3(u, v + half, high)]
      : isProduct
        ? [p3(u - half, v, low), p3(u + half, v, low), p3(u - half, v, high), p3(u + half, v, high)]
        : [p3(-half, 0, low), p3(half, 0, low), p3(-half, 0, high), p3(half, 0, high)];
    const box = drawFrame(c, camera, corners, isProduct ? 58 : 46, COLORS.target, now);
    if (box && isProduct && !hasPicture) {
      // The drawn shelves hold plain boxes; put the real product in the frame.
      const size = Math.min(box.right - box.left, box.bottom - box.top) * 0.62;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#000';
      c.font = `${size}px sans-serif`;
      c.fillText(target.product.emoji, (box.left + box.right) / 2, (box.top + box.bottom) / 2);
    }
    if (box && !isProduct) {
      drawTag(c, Math.min(width - 70, Math.max(70, (box.left + box.right) / 2)), Math.max(topInset + 46, box.top - 46), stall.name, `עוד ${formatMeters(length)}`, COLORS.target);
    }

    const turn = turnBetween(pose.heading, headingBetween(pose.point, isProduct ? spot : path[1] ?? spot));
    if (Math.abs(turn) > 38) {
      // Out of the picture: point to the side to turn to.
      const x = turn > 0 ? width - 30 : 30;
      const nudge = 6 * Math.sin(now / 180) * Math.sign(turn);
      c.save();
      c.translate(x + nudge, height * 0.46);
      c.scale(Math.sign(turn), 1);
      c.strokeStyle = COLORS.target;
      c.shadowColor = COLORS.target;
      c.shadowBlur = 12;
      c.lineWidth = 8;
      c.lineCap = c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(-9, -22);
      c.lineTo(9, 0);
      c.lineTo(-9, 22);
      c.stroke();
      c.restore();
    }
  });

  const drag = useRef<{ x: number; y: number } | null>(null);
  return (
    <div className="ar">
      <video ref={videoRef} playsInline muted hidden={!hasPicture} />
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`תצוגת מצלמה עם סימון הדרך אל ${target.stall.name}`}
        onPointerDown={(e) => {
          if (!onLook) return;
          drag.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current || !onLook) return;
          onLook((drag.current.x - e.clientX) * 0.2, (e.clientY - drag.current.y) * 0.14);
          drag.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
    </div>
  );
}
