import type { Heading, Point } from '../types/market';
import { headingVector } from './geometry';

/** Map position plus metres above the ground. */
export type Point3 = readonly [x: number, y: number, z: number];

const EYE_HEIGHT = 1.55;
const NEAR = 0.12;
const VERTICAL_FIELD_OF_VIEW = 62;

/** A pinhole camera held at eye height: turns market positions into screen pixels. */
export class Camera {
  readonly focal: number;
  private readonly forward: Point;
  private readonly right: Point;
  private readonly sin: number;
  private readonly cos: number;

  constructor(readonly position: Point, heading: Heading, pitch: number, readonly width: number, readonly height: number) {
    this.forward = headingVector(heading);
    this.right = headingVector(heading + 90);
    this.sin = Math.sin((pitch * Math.PI) / 180);
    this.cos = Math.cos((pitch * Math.PI) / 180);
    this.focal = height / 2 / Math.tan((VERTICAL_FIELD_OF_VIEW * Math.PI) / 360);
  }

  /** Metres to the right, up and ahead of the camera. */
  private toView([x, y, z]: Point3): [number, number, number] {
    const dx = x - this.position.x;
    const dy = y - this.position.y;
    const ahead = dx * this.forward.x + dy * this.forward.y;
    const up = z - EYE_HEIGHT;
    return [dx * this.right.x + dy * this.right.y, up * this.cos - ahead * this.sin, ahead * this.cos + up * this.sin];
  }

  private toScreen([right, up, ahead]: [number, number, number]): Point {
    return { x: this.width / 2 + (this.focal * right) / ahead, y: this.height / 2 - (this.focal * up) / ahead };
  }

  /** Null when the point is behind the camera. */
  project(p: Point3): (Point & { scale: number }) | null {
    const view = this.toView(p);
    return view[2] < NEAR ? null : { ...this.toScreen(view), scale: this.focal / view[2] };
  }

  /** Projects a polygon, cutting off whatever is behind the camera. */
  polygon(points: readonly Point3[]): Point[] {
    const views = points.map((p) => this.toView(p));
    const kept: [number, number, number][] = [];
    for (const [i, a] of views.entries()) {
      const b = views[(i + 1) % views.length]!;
      if (a[2] >= NEAR) kept.push(a);
      if (a[2] >= NEAR !== b[2] >= NEAR) {
        const t = (NEAR - a[2]) / (b[2] - a[2]);
        kept.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
      }
    }
    return kept.map((v) => this.toScreen(v));
  }

  /** Screen row of the horizon. */
  get horizon(): number {
    return this.height / 2 + (this.focal * this.sin) / this.cos;
  }
}
