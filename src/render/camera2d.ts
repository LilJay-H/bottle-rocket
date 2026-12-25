import { MILESTONES, PHYSICS_CONSTANTS } from '../catalog';
import type { MilestoneDef, SimSnapshot } from '../types/contracts';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface KnownWorldBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly nextMilestone: MilestoneDef;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 2D side-view dynamic follow camera with non-flight free map panning,
 * inertial damping, known-world bounds, and smooth return to launchpad.
 * World coordinates: +x right (meters), +y up (meters), ground at y = 0.
 * Strictly read-only consumer of SimSnapshot.
 */
export class Camera2D {
  x = 8; // world center X (m)
  y = 4; // world center Y (m)
  pixelsPerMeter = 28;

  freePanActive = false;
  private panVx = 0; // world m/s
  private panVy = 0; // world m/s

  private width = 1280;
  private height = 720;

  setViewport(width: number, height: number): void {
    this.width = Math.max(320, width);
    this.height = Math.max(240, height);
  }

  getViewport(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  getLaunchpadView(): { x: number; y: number; ppm: number } {
    const ppm = Math.max(22, Math.min(34, this.width / 46));
    // Anchor x=0m at 46% of viewport width so rocket, drag arc & windsock (x=-2.2m)
    // sit cleanly to the right of the bottom-left #launchpad-deck at 1280x720 and 1440x900.
    const padScreenXRatio = 0.46;
    const groundScreenYRatio = 0.68;
    const x = (this.width * (0.5 - padScreenXRatio)) / ppm;
    const y = (this.height * (groundScreenYRatio - 0.5)) / ppm;
    return { x, y, ppm };
  }

  getKnownWorldBounds(snapshot: SimSnapshot): KnownWorldBounds {
    const minX = PHYSICS_CONSTANTS.X_MIN; // -15m hay bale
    const reached = new Set(snapshot.economy.reachedMilestones);
    const nextMilestone =
      MILESTONES.find((m) => !reached.has(m.id)) ?? MILESTONES[MILESTONES.length - 1];
    const farAnchor = Math.max(snapshot.economy.bestDistance, nextMilestone.distance);
    const maxX = Math.max(30, farAnchor * 1.2);
    return { minX, maxX, nextMilestone };
  }

  getPanLimits(snapshot: SimSnapshot): {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } {
    const known = this.getKnownWorldBounds(snapshot);
    const pad = this.getLaunchpadView();
    const minY = Math.max(1.2, pad.y - 3.5);
    const maxY = Math.max(26, Math.min(130, (known.maxX - known.minX) * 0.35 + 12));
    return {
      minX: known.minX,
      maxX: known.maxX,
      minY,
      maxY,
    };
  }

  resetToLaunchpad(): void {
    const view = this.getLaunchpadView();
    this.x = view.x;
    this.y = view.y;
    this.pixelsPerMeter = view.ppm;
    this.freePanActive = false;
    this.panVx = 0;
    this.panVy = 0;
  }

  returnToLaunchpad(): void {
    this.freePanActive = false;
    this.panVx = 0;
    this.panVy = 0;
  }

  isPannedAway(): boolean {
    const pad = this.getLaunchpadView();
    return this.freePanActive || Math.hypot(this.x - pad.x, this.y - pad.y) > 0.3;
  }

  isGliding(): boolean {
    return this.freePanActive && Math.hypot(this.panVx, this.panVy) > 0.25;
  }

  panByScreenDelta(dxPx: number, dyPx: number, snapshot: SimSnapshot): void {
    const ppm = Math.max(1, this.pixelsPerMeter);
    this.freePanActive = true;
    this.panVx = 0;
    this.panVy = 0;
    this.x -= dxPx / ppm;
    this.y += dyPx / ppm;
    this.clampToPanLimits(snapshot);
  }

  setPanVelocity(vxMs: number, vyMs: number): void {
    if (!this.freePanActive) return;
    // Cap max fling speed for pleasant readability
    const maxSpeed = 160;
    const speed = Math.hypot(vxMs, vyMs);
    if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      this.panVx = vxMs * scale;
      this.panVy = vyMs * scale;
    } else {
      this.panVx = vxMs;
      this.panVy = vyMs;
    }
  }

  addPanImpulse(vxMs: number, vyMs: number, snapshot: SimSnapshot): void {
    this.freePanActive = true;
    this.panVx = clamp(this.panVx * 0.5 + vxMs, -140, 140);
    this.panVy = clamp(this.panVy * 0.5 + vyMs, -90, 90);
    this.clampToPanLimits(snapshot);
  }

  jumpToWorld(wx: number, wy: number | null, snapshot: SimSnapshot): void {
    this.freePanActive = true;
    this.panVx = 0;
    this.panVy = 0;
    this.x = wx;
    if (wy !== null) {
      this.y = wy;
    }
    this.clampToPanLimits(snapshot);
  }

  private clampToPanLimits(snapshot: SimSnapshot): void {
    const lim = this.getPanLimits(snapshot);
    if (this.x < lim.minX) {
      this.x = lim.minX;
      if (this.panVx < 0) this.panVx = 0;
    } else if (this.x > lim.maxX) {
      this.x = lim.maxX;
      if (this.panVx > 0) this.panVx = 0;
    }
    if (this.y < lim.minY) {
      this.y = lim.minY;
      if (this.panVy < 0) this.panVy = 0;
    } else if (this.y > lim.maxY) {
      this.y = lim.maxY;
      if (this.panVy > 0) this.panVy = 0;
    }
  }

  update(snapshot: SimSnapshot, dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0.001, dt));
    const lerp = 1 - Math.exp(-6.5 * safeDt);

    if (snapshot.phase === 'launchpad') {
      const view = this.getLaunchpadView();
      this.pixelsPerMeter += (view.ppm - this.pixelsPerMeter) * lerp;

      // Auto-return to launchpad as soon as ignition quick-pump begins
      if (snapshot.isQuickPumping) {
        this.returnToLaunchpad();
      }

      if (this.freePanActive) {
        if (Math.abs(this.panVx) > 0.01 || Math.abs(this.panVy) > 0.01) {
          this.x += this.panVx * safeDt;
          this.y += this.panVy * safeDt;
          const damp = Math.exp(-5.5 * safeDt);
          this.panVx *= damp;
          this.panVy *= damp;
          if (Math.hypot(this.panVx, this.panVy) < 0.15) {
            this.panVx = 0;
            this.panVy = 0;
          }
          this.clampToPanLimits(snapshot);
        }
        return;
      }

      const returnLerp = 1 - Math.exp(-9.5 * safeDt);
      this.x += (view.x - this.x) * returnLerp;
      this.y += (view.y - this.y) * returnLerp;
      return;
    }

    // Flight & result phases: disable free-pan and follow rocket normally
    this.freePanActive = false;
    this.panVx = 0;
    this.panVy = 0;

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
