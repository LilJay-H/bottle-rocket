import { MILESTONES } from '../catalog';
import type { MilestoneDef, SimSnapshot } from '../types/contracts';
import type { Camera2D } from './camera2d';

const INK = '#1E293B';
const TAPE_YELLOW = '#FACC15';
const RECORD_RED = '#DC2626';
const ROCKET_BLUE = '#38BDF8';

const MINI_W = 200;
const MINI_H = 112;
const MINI_MARGIN_RIGHT = 16;
const MINI_TOP = 58; // Leaves 14px clearance below top-right #btn-top-workshop HUD button
const PAD_X = 8;

const FADE_IN_SEC = 0.12;
const FADE_OUT_SEC = 0.25;
const IDLE_HIDE_SEC = 2.0;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface MinimapRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Hand-journal translucent top-right minimap for free map exploration.
 * Hidden at rest; fades in (~120ms) after >1s panning or >half-screen travel,
 * stays 2s after interaction ends, then fades out (~250ms).
 */
export class MinimapRenderer {
  opacity = 0;
  private targetVisible = false;
  private panDuration = 0;
  private panTravelPx = 0;
  private idleTimer = 0;

  getRect(viewportWidth: number): MinimapRect {
    return {
      x: Math.max(12, viewportWidth - MINI_W - MINI_MARGIN_RIGHT),
      y: MINI_TOP,
      w: MINI_W,
      h: MINI_H,
    };
  }

  isInteractive(): boolean {
    return this.opacity > 0.08;
  }

  contains(sx: number, sy: number, viewportWidth: number): boolean {
    if (!this.isInteractive()) return false;
    const r = this.getRect(viewportWidth);
    return sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h;
  }

  recordPanMotion(
    dt: number,
    distPx: number,
    movedFromPadPx: number,
    viewportWidth: number
  ): void {
    this.panDuration += dt;
    this.panTravelPx += distPx;
    this.idleTimer = 0;

    if (
      this.panDuration >= 1.0 ||
      movedFromPadPx >= viewportWidth * 0.5 ||
      this.panTravelPx >= viewportWidth * 0.5
    ) {
      this.targetVisible = true;
    }
  }

  keepAlive(): void {
    this.targetVisible = true;
    this.idleTimer = 0;
  }

  hide(immediate = false): void {
    this.targetVisible = false;
    this.panDuration = 0;
    this.panTravelPx = 0;
    this.idleTimer = 0;
    if (immediate) this.opacity = 0;
  }

  update(
    dt: number,
    isInteracting: boolean,
    camera: Camera2D,
    viewportWidth: number
  ): void {
    const safeDt = Math.min(0.1, Math.max(0.001, dt));
    const pad = camera.getLaunchpadView();
    const movedFromPadPx = Math.hypot(
      (camera.x - pad.x) * camera.pixelsPerMeter,
      (camera.y - pad.y) * camera.pixelsPerMeter
    );

    if (isInteracting) {
      this.idleTimer = 0;
      if (movedFromPadPx >= viewportWidth * 0.5) {
        this.targetVisible = true;
      }
    } else if (camera.isGliding()) {
      if (movedFromPadPx >= viewportWidth * 0.5) {
        this.targetVisible = true;
      }
      this.idleTimer = 0;
    } else {
      this.idleTimer += safeDt;
      if (this.idleTimer >= IDLE_HIDE_SEC) {
        this.targetVisible = false;
        this.panDuration = 0;
        this.panTravelPx = 0;
      }
    }

    if (this.targetVisible) {
      this.opacity = Math.min(1, this.opacity + safeDt / FADE_IN_SEC);
    } else {
      this.opacity = Math.max(0, this.opacity - safeDt / FADE_OUT_SEC);
    }
  }

  private getProjection(viewportWidth: number, camera: Camera2D, snapshot: SimSnapshot) {
    const rect = this.getRect(viewportWidth);
    const known = camera.getKnownWorldBounds(snapshot);
    const spanX = Math.max(10, known.maxX - known.minX);
    const innerLeft = rect.x + PAD_X;
    const innerW = rect.w - PAD_X * 2;
    const groundY = rect.y + rect.h * 0.78;
    const skyTop = rect.y + 8;
    const skyH = groundY - skyTop;
    const maxWorldY = Math.max(24, spanX * 0.34);

    const wxToX = (wx: number) => innerLeft + ((wx - known.minX) / spanX) * innerW;
    const wyToY = (wy: number) => groundY - (wy / maxWorldY) * skyH;
    const xToWx = (sx: number) =>
      known.minX + clamp((sx - innerLeft) / innerW, 0, 1) * spanX;
    const yToWy = (sy: number) => ((groundY - sy) / skyH) * maxWorldY;

    return {
      rect,
      known,
      spanX,
      innerLeft,
      innerW,
      groundY,
      skyTop,
      skyH,
      maxWorldY,
      wxToX,
      wyToY,
      xToWx,
      yToWy,
    };
  }

  screenToWorld(
    sx: number,
    sy: number,
    viewportWidth: number,
    camera: Camera2D,
    snapshot: SimSnapshot
  ): { x: number; y: number } {
    const proj = this.getProjection(viewportWidth, camera, snapshot);
    const wx = proj.xToWx(sx);
    // Keep camera comfortably grounded when clicking near/below horizon; allow sky jump if clicking high
    const padY = camera.getLaunchpadView().y;
    const rawWy = proj.yToWy(sy);
    const wy = rawWy > padY + 4 ? rawWy : padY;
    return { x: wx, y: wy };
  }

  getViewportBoxRect(
    viewportWidth: number,
    camera: Camera2D,
    snapshot: SimSnapshot
  ): MinimapRect {
    const proj = this.getProjection(viewportWidth, camera, snapshot);
    const vis = camera.getVisibleBounds();
    const rawX0 = proj.wxToX(vis.minX);
    const rawX1 = proj.wxToX(vis.maxX);
    const rawY0 = proj.wyToY(vis.maxY);
    const rawY1 = proj.wyToY(vis.minY);

    const w = Math.max(14, Math.min(proj.rect.w - 6, rawX1 - rawX0));
    const h = Math.max(12, Math.min(proj.rect.h - 6, rawY1 - rawY0));
    const cx = (rawX0 + rawX1) * 0.5;
    const cy = (rawY0 + rawY1) * 0.5;

    const x = clamp(cx - w * 0.5, proj.rect.x + 3, proj.rect.x + proj.rect.w - w - 3);
    const y = clamp(cy - h * 0.5, proj.rect.y + 3, proj.rect.y + proj.rect.h - h - 3);
    return { x, y, w, h };
  }

  private drawMiniLandmark(
    ctx: CanvasRenderingContext2D,
    ms: MilestoneDef,
    mx: number,
    groundY: number,
    isNext: boolean
  ): void {
    ctx.save();
    ctx.fillStyle = isNext ? 'rgba(249, 115, 22, 0.35)' : 'rgba(30, 41, 59, 0.25)';
    ctx.strokeStyle = isNext ? '#EA580C' : 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = isNext ? 1.2 : 1;

    switch (ms.visualKind) {
      case 'sandbox':
        ctx.fillRect(mx - 4, groundY - 3, 8, 3);
        break;
      case 'wall':
        ctx.fillRect(mx - 2, groundY - 9, 4, 9);
        break;
      case 'shop':
        ctx.fillRect(mx - 5, groundY - 9, 10, 9);
        break;
      case 'lake':
        ctx.fillRect(mx - 7, groundY - 2, 14, 3);
        break;
      case 'bridge':
        ctx.beginPath();
        ctx.moveTo(mx - 7, groundY);
        ctx.quadraticCurveTo(mx, groundY - 11, mx + 7, groundY);
        ctx.stroke();
        break;
      case 'tower':
        ctx.beginPath();
        ctx.moveTo(mx - 4, groundY);
        ctx.lineTo(mx, groundY - 18);
        ctx.lineTo(mx + 4, groundY);
        ctx.closePath();
        ctx.fill();
        break;
    }

    if (isNext) {
      // Clear target marker & distance label for next milestone
      ctx.strokeStyle = '#EA580C';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(mx, groundY);
      ctx.lineTo(mx, groundY - 19);
      ctx.stroke();

      ctx.fillStyle = '#F97316';
      ctx.beginPath();
      ctx.arc(mx, groundY - 20, 2.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = INK;
      ctx.font = '700 9px "Bahnschrift", "Segoe UI", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${ms.distance}m`, mx, groundY - 24);
    }
    ctx.restore();
  }

  draw(
    ctx: CanvasRenderingContext2D,
    camera: Camera2D,
    snapshot: SimSnapshot,
    viewportWidth: number,
    active: boolean
  ): void {
    if (this.opacity <= 0.005) return;

    const proj = this.getProjection(viewportWidth, camera, snapshot);
    const { rect, known, groundY, wxToX, wyToY } = proj;

    ctx.save();
    ctx.globalAlpha = this.opacity;

    // 1. Hard offset shadow (2px 2px 0 rgba(30,41,59,0.22))
    ctx.fillStyle = 'rgba(30, 41, 59, 0.22)';
    ctx.beginPath();
    ctx.roundRect(rect.x + 2, rect.y + 2, rect.w, rect.h, 6);
    ctx.fill();

    // 2. Warm translucent paper card rgba(247,244,236,0.78)
    ctx.fillStyle = 'rgba(247, 244, 236, 0.78)';
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 6);
    ctx.fill();

    // Clipped interior contents
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 6);
    ctx.clip();

    // 3. Bottom 22% translucent soil band rgba(120,90,60,0.25)
    ctx.fillStyle = 'rgba(120, 90, 60, 0.25)';
    ctx.fillRect(rect.x, groundY, rect.w, rect.y + rect.h - groundY);

    // 4. Translucent ink horizon line (1.5px) + short vertical distance ticks
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rect.x, groundY);
    ctx.lineTo(rect.x + rect.w, groundY);
    ctx.stroke();

    const tickStep = proj.spanX > 260 ? 100 : proj.spanX > 110 ? 50 : 25;
    const firstTick = Math.ceil(known.minX / tickStep) * tickStep;
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
    ctx.fillStyle = 'rgba(30, 41, 59, 0.65)';
    ctx.lineWidth = 1;
    ctx.font = '600 8px "Bahnschrift", "Segoe UI", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let x = firstTick; x <= known.maxX; x += tickStep) {
      const tx = wxToX(x);
      if (tx < rect.x + 6 || tx > rect.x + rect.w - 6) continue;
      ctx.beginPath();
      ctx.moveTo(tx, groundY);
      ctx.lineTo(tx, groundY + 4);
      ctx.stroke();
      if (x === 0 || x % (tickStep * 2) === 0 || tickStep === 25) {
        ctx.fillText(`${x}m`, tx, groundY + 6);
      }
    }

    // 5. Distant landmark silhouettes + highlighted next milestone
    for (const ms of MILESTONES) {
      if (ms.distance >= known.minX && ms.distance <= known.maxX) {
        const mx = wxToX(ms.distance);
        this.drawMiniLandmark(ctx, ms, mx, groundY, ms.id === known.nextMilestone.id);
      }
    }

    // 6. Launchpad base marker at x = 0
    const padX = wxToX(0);
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.fillRect(padX - 4, groundY - 2.5, 8, 3);
    ctx.strokeRect(padX - 4, groundY - 2.5, 8, 3);

    // 7. Previous ghost trail (subtle reference)
    if (snapshot.ghostTrail.length >= 2) {
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      for (let i = 0; i < snapshot.ghostTrail.length; i++) {
        const pt = snapshot.ghostTrail[i];
        const px = wxToX(pt.x);
        const py = wyToY(Math.max(0, pt.y));
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 8. Best record flag (small vermilion triangle #DC2626)
    if (snapshot.economy.bestDistance > 0.5) {
      const fx = wxToX(snapshot.economy.bestDistance);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(fx, groundY);
      ctx.lineTo(fx, groundY - 13);
      ctx.stroke();

      ctx.fillStyle = RECORD_RED;
      ctx.beginPath();
      ctx.moveTo(fx, groundY - 13);
      ctx.lineTo(fx + 7, groundY - 10);
      ctx.lineTo(fx, groundY - 7);
      ctx.closePath();
      ctx.fill();
    }

    // 9. Rocket position dot (#38BDF8 sky-blue dot with ink stroke)
    const rocketY = snapshot.phase === 'launchpad' ? 0.5 : Math.max(0, snapshot.y);
    const rx = wxToX(snapshot.x);
    const ry = clamp(wyToY(rocketY), rect.y + 6, groundY - 2);
    ctx.fillStyle = ROCKET_BLUE;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(rx, ry, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 10. Current viewport rectangle (1.5px #FACC15 + rgba(250,204,21,0.14) fill)
    const vbox = this.getViewportBoxRect(viewportWidth, camera, snapshot);
    ctx.fillStyle = active ? 'rgba(250, 204, 21, 0.22)' : 'rgba(250, 204, 21, 0.14)';
    ctx.strokeStyle = TAPE_YELLOW;
    ctx.lineWidth = active ? 2 : 1.5;
    ctx.beginPath();
    ctx.roundRect(vbox.x, vbox.y, vbox.w, vbox.h, 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();

    // 11. Card crisp border (1.5px #1E293B, 6px radius)
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 6);
    ctx.stroke();

    // 12. Top-center tilted (~3 deg) translucent #FACC15 tape strip
    ctx.save();
    ctx.translate(rect.x + rect.w * 0.5, rect.y);
    ctx.rotate((3 * Math.PI) / 180);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.78)';
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.fillRect(-17, -4.5, 34, 9);
    ctx.strokeRect(-17, -4.5, 34, 9);
    ctx.restore();

    ctx.restore();
  }
}
