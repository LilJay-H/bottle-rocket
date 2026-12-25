import type { SimSnapshot } from '../types/contracts';

export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * 2D side-view dynamic follow camera.
 * World coordinates: +x right (meters), +y up (meters), ground at y = 0.
 * Strictly read-only consumer of SimSnapshot.
 */
export class Camera2D {
  x = 8; // world center X (m)
  y = 4; // world center Y (m)
  pixelsPerMeter = 28;

  private width = 1280;
  private height = 720;

  setViewport(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(240, height);
  }

  resetToLaunchpad(): void {
    this.x = 7.5;
    this.y = 4.2;
    this.pixelsPerMeter = Math.max(22, Math.min(38, this.width / 36));
  }

  update(snapshot: SimSnapshot, dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0.001, dt));
    const lerp = 1 - Math.exp(-6.5 * safeDt);

    if (snapshot.phase === 'launchpad') {
      const targetPpm = Math.max(22, Math.min(38, this.width / 36));
      const targetX = 7.5;
      const targetY = 4.2;
      this.pixelsPerMeter += (targetPpm - this.pixelsPerMeter) * lerp;
      this.x += (targetX - this.x) * lerp;
      this.y += (targetY - this.y) * lerp;
      return;
    }

    // Dynamic zoom based on altitude and speed
    const alt = Math.max(0, snapshot.y);
    const spd = snapshot.speed;
    const desiredVisibleHeight = Math.max(14, Math.min(130, alt * 1.65 + 14 + spd * 0.25));
    const targetPpm = Math.max(
      4.5,
      Math.min(34, (this.height * 0.72) / desiredVisibleHeight)
    );

    this.pixelsPerMeter += (targetPpm - this.pixelsPerMeter) * lerp;

    const lookAheadX = snapshot.onGround ? 0 : Math.max(-4, Math.min(18, snapshot.vx * 0.28));
    const targetX = snapshot.x + lookAheadX;

    // Keep ground visible in bottom 18% when low, otherwise center smoothly on rocket
    const minCenterY = (this.height * 0.32) / this.pixelsPerMeter;
    const targetY = Math.max(minCenterY, alt * 0.62);

    this.x += (targetX - this.x) * lerp;
    this.y += (targetY - this.y) * lerp;
  }

  worldToScreen(wx: number, wy: number): ScreenPoint {
    const sx = this.width * 0.5 + (wx - this.x) * this.pixelsPerMeter;
    const sy = this.height * 0.5 - (wy - this.y) * this.pixelsPerMeter;
    return { x: sx, y: sy };
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const wx = this.x + (sx - this.width * 0.5) / this.pixelsPerMeter;
    const wy = this.y - (sy - this.height * 0.5) / this.pixelsPerMeter;
    return { x: wx, y: wy };
  }

  getVisibleBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    const halfW = (this.width * 0.5) / this.pixelsPerMeter;
    const halfH = (this.height * 0.5) / this.pixelsPerMeter;
    return {
      minX: this.x - halfW,
      maxX: this.x + halfW,
      minY: this.y - halfH,
      maxY: this.y + halfH,
    };
  }
}
