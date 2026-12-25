import type { GameActions, SimSnapshot } from '../types/contracts';
import type { Camera2D, ScreenPoint } from './camera2d';
import type { MinimapRenderer } from './minimapRenderer';

const INK = '#1E293B';
const MUTED = '#475569';
const PAPER = '#F7F4EC';
const TAPE_YELLOW = '#FACC15';
const MINT_SAFE = '#6EE7B7';
const DANGER_RED = '#DC2626';
const AIM_ORANGE = '#F97316';

// Underground 240-deg pressure gauge geometry (diameter = 92px, within 84~96px spec)
const GAUGE_OUTER_R = 46;
const GAUGE_BEZEL_W = 6;
const GAUGE_DIAL_R = GAUGE_OUTER_R - GAUGE_BEZEL_W;
const GAUGE_START_ANG = (150 * Math.PI) / 180; // 7 o'clock
const GAUGE_SWEEP_ANG = (240 * Math.PI) / 180; // 240 deg clockwise to 5 o'clock
const GAUGE_END_ANG = GAUGE_START_ANG + GAUGE_SWEEP_ANG;

type DragKind = 'water' | 'angle' | 'pressure' | 'pan' | 'minimap';

interface DragState {
  id: number;
  kind: DragKind;
  offset: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  vxMs: number;
  vyMs: number;
  movedPx: number;
  miniOffsetX: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class PadControls {
  private snapshot?: SimSnapshot;
  private origin: ScreenPoint = { x: 0, y: 0 };
  private padGround: ScreenPoint = { x: 0, y: 0 };
  private padLengthPx = 74;
  private viewportWidth = 1280;
  private viewportHeight = 720;

  private hoverKind: DragKind | null = null;
  private drag?: DragState;
  private lastBlankTap = { time: 0, x: 0, y: 0 };

  constructor(
    private canvas: HTMLCanvasElement,
    private actions: GameActions,
    private camera: Camera2D,
    private minimap: MinimapRenderer
  ) {
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    const release = (e: PointerEvent) => this.up(e);
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('lostpointercapture', release);
    canvas.addEventListener('pointerleave', () => {
      if (!this.drag) {
        this.hoverKind = null;
        this.updateCursor();
      }
    });
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('dblclick', (e) => this.onDblClick(e));
    window.addEventListener('blur', () => this.cancel());
  }

  cancel(): void {
    this.drag = undefined;
    this.hoverKind = null;
    this.snapshot = undefined;
    this.updateCursor();
  }

  isPanningOrMinimap(): boolean {
    return this.drag?.kind === 'pan' || this.drag?.kind === 'minimap';
  }

  isMinimapActive(): boolean {
    return this.drag?.kind === 'minimap' || this.hoverKind === 'minimap';
  }

  tickPanHold(dt: number): void {
    const s = this.snapshot;
    if (!s || this.drag?.kind !== 'pan') return;
    const pad = this.camera.getLaunchpadView();
    const movedFromPadPx = Math.hypot(
      (this.camera.x - pad.x) * this.camera.pixelsPerMeter,
      (this.camera.y - pad.y) * this.camera.pixelsPerMeter
    );
    // Holding & dragging map counts toward the 1s minimap reveal threshold
    if (this.drag.movedPx > 4) {
      this.minimap.recordPanMotion(dt, 0, movedFromPadPx, this.viewportWidth);
    }
  }

  private updateCursor(): void {
    if (this.drag) {
      this.canvas.style.cursor = 'grabbing';
    } else if (this.hoverKind === 'minimap') {
      this.canvas.style.cursor = 'pointer';
    } else if (this.hoverKind) {
      this.canvas.style.cursor = 'grab';
    } else {
      this.canvas.style.cursor = '';
    }
  }

  private getAimRadius(): number {
    return Math.max(118, this.padLengthPx + 46);
  }

  private getGaugeCenter(): ScreenPoint {
    // Embedded directly under the launchpad in soil; never blocks the right side
    const maxY = Math.max(this.padGround.y + 72, this.viewportHeight - 96);
    const y = Math.min(maxY, this.padGround.y + 88);
    return { x: this.padGround.x, y };
  }

  private getHandleScreenPoint(s: SimSnapshot): ScreenPoint {
    const angleRad = (s.launchParams.angleDeg * Math.PI) / 180;
    const r = this.getAimRadius();
    return {
      x: this.origin.x + Math.cos(angleRad) * r,
      y: this.origin.y - Math.sin(angleRad) * r,
    };
  }

  private pointerCoords(e: PointerEvent | MouseEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const x = sx - this.origin.x;
    const y = sy - this.origin.y;
    const angle = this.snapshot!.theta;
    const along = x * Math.cos(angle) - y * Math.sin(angle);
    const across = x * Math.sin(angle) + y * Math.cos(angle);
    return { sx, sy, x, y, along, across };
  }

  private geometry(s: SimSnapshot) {
    const bottle = s.resolvedLoadout.bottle;
    const [min, max] = bottle.waterRange;
    const span = (max - min) * this.padLengthPx;
    const surface = min * this.padLengthPx + span * s.launchParams.fillRatio;
    const diamRatio = bottle.id === 'bottle_double' ? 0.24 : 0.3;
    const radius = (this.padLengthPx * diamRatio) / 2;
    return { span, surface, radius };
  }

  private hitTestControl(e: PointerEvent | MouseEvent, s: SimSnapshot): DragKind | null {
    const { sx, sy, x, y, along, across } = this.pointerCoords(e);

    // 0. Top-right minimap (only when visible)
    if (this.minimap.contains(sx, sy, this.viewportWidth)) {
      return 'minimap';
    }

    // 1. Underground pressure gauge (dial + paper tag below)
    const gc = this.getGaugeCenter();
    const gdx = sx - gc.x;
    const gdy = sy - gc.y;
    const inDial = Math.hypot(gdx, gdy) <= GAUGE_OUTER_R + 18;
    const inTag =
      Math.abs(gdx) <= 135 &&
      gdy >= GAUGE_OUTER_R &&
      gdy <= GAUGE_OUTER_R + 48;
    if (inDial || inTag) return 'pressure';

    // 2. Aim handle dot & outer angle arc band (strictly outside bottle water hitbox)
    const handle = this.getHandleScreenPoint(s);
    const distHandle = Math.hypot(sx - handle.x, sy - handle.y);
    const distOrigin = Math.hypot(x, y);
    const aimR = this.getAimRadius();
    if (
      distHandle <= 26 ||
      (distOrigin >= this.padLengthPx + 24 &&
        distOrigin <= aimR + 30 &&
        y <= 14 &&
        x >= -14)
    ) {
      return 'angle';
    }

    // 3. Oversized water-drag hitbox around the shrunken bottle (never shrinks with bottle)
    const { radius } = this.geometry(s);
    const waterHalfWidth = Math.max(36, radius + 24);
    if (
      along >= -16 &&
      along <= this.padLengthPx + 18 &&
      Math.abs(across) <= waterHalfWidth
    ) {
      return 'water';
    }

    return null;
  }

  private applyPressureFromPointer(sx: number, sy: number, s: SimSnapshot): void {
    const gc = this.getGaugeCenter();
    const dx = sx - gc.x;
    const dy = sy - gc.y;
    const r = Math.hypot(dx, dy);

    let t: number;
    if (r >= 24 && dy < GAUGE_OUTER_R * 0.7) {
      // Radial drag along the 240-deg dial rim
      let rel = Math.atan2(dy, dx) - GAUGE_START_ANG;
      while (rel < 0) rel += Math.PI * 2;
      while (rel >= Math.PI * 2) rel -= Math.PI * 2;

      if (rel <= GAUGE_SWEEP_ANG) {
        t = rel / GAUGE_SWEEP_ANG;
      } else {
        const deadMid = GAUGE_SWEEP_ANG + (Math.PI * 2 - GAUGE_SWEEP_ANG) * 0.5;
        t = rel < deadMid ? 1 : 0;
      }
    } else {
      // Smooth horizontal drag across the dial center or paper tag
      t = clamp((dx + GAUGE_OUTER_R) / (GAUGE_OUTER_R * 2), 0, 1);
    }

    const { pBurstBar } = s.evaluation;
    const chem = (s.effectivePressureBar ?? s.currentPressureBar) - s.currentPressureBar;
    const targetEff = 1.0 + t * Math.max(0.1, pBurstBar - 1.0);
    const rawTarget = clamp(targetEff - chem, 1.0, pBurstBar);
    const rounded = Math.round(rawTarget * 10) / 10;
    this.actions.setTargetPressure(rounded);
  }

  private applyAngleFromPointer(e: PointerEvent): void {
    const { x, y } = this.pointerCoords(e);
    const deg = Math.round(
      (Math.atan2(Math.max(0.05, -y), Math.max(0.05, x)) * 180) / Math.PI
    );
    this.actions.setAngle(clamp(deg, 15, 85));
  }

  private down(e: PointerEvent): void {
    const s = this.snapshot;
    if (!s || s.phase !== 'launchpad' || s.isQuickPumping || this.drag || e.button !== 0) {
      return;
    }

    const { sx, sy, along } = this.pointerCoords(e);
    const hit = this.hitTestControl(e, s);
    const now = performance.now();

    if (hit === 'minimap') {
      this.minimap.keepAlive();
      const vbox = this.minimap.getViewportBoxRect(this.viewportWidth, this.camera, s);
      const insideBox =
        sx >= vbox.x && sx <= vbox.x + vbox.w && sy >= vbox.y && sy <= vbox.y + vbox.h;
      const worldPt = this.minimap.screenToWorld(sx, sy, this.viewportWidth, this.camera, s);
      const miniOffsetX = insideBox ? worldPt.x - this.camera.x : 0;
      if (!insideBox) {
        this.camera.jumpToWorld(worldPt.x, worldPt.y, s);
      }
      this.drag = {
        id: e.pointerId,
        kind: 'minimap',
        offset: 0,
        lastX: sx,
        lastY: sy,
        lastTime: now,
        vxMs: 0,
        vyMs: 0,
        movedPx: 0,
        miniOffsetX,
      };
    } else if (hit === 'water' || hit === 'angle' || hit === 'pressure') {
      // Interacting with bottle/aim/pressure auto-returns camera to launchpad
      if (this.camera.isPannedAway()) {
        this.camera.returnToLaunchpad();
        this.minimap.hide(false);
      }
      const offset = hit === 'water' ? along - this.geometry(s).surface : 0;
      this.drag = {
        id: e.pointerId,
        kind: hit,
        offset,
        lastX: sx,
        lastY: sy,
        lastTime: now,
        vxMs: 0,
        vyMs: 0,
        movedPx: 0,
        miniOffsetX: 0,
      };
      if (hit === 'angle') {
        this.applyAngleFromPointer(e);
      } else if (hit === 'pressure') {
        this.applyPressureFromPointer(sx, sy, s);
      }
    } else {
      // Blank space: check rapid double-tap or start free map pan
      const dtTap = now - this.lastBlankTap.time;
      const distTap = Math.hypot(sx - this.lastBlankTap.x, sy - this.lastBlankTap.y);
      if (dtTap < 320 && distTap < 16) {
        this.lastBlankTap = { time: 0, x: 0, y: 0 };
        this.camera.returnToLaunchpad();
        this.minimap.hide(false);
        return;
      }
      this.lastBlankTap = { time: now, x: sx, y: sy };

      // Stop any ongoing inertia on fresh grab
      this.camera.setPanVelocity(0, 0);
      this.drag = {
        id: e.pointerId,
        kind: 'pan',
        offset: 0,
        lastX: sx,
        lastY: sy,
        lastTime: now,
        vxMs: 0,
        vyMs: 0,
        movedPx: 0,
        miniOffsetX: 0,
      };
    }

    this.hoverKind = this.drag.kind;
    this.canvas.setPointerCapture(e.pointerId);
    this.updateCursor();
  }

  private move(e: PointerEvent): void {
    const s = this.snapshot;
    if (!s || s.phase !== 'launchpad' || s.isQuickPumping) return;

    if (!this.drag) {
      const nextHover = this.hitTestControl(e, s);
      if (nextHover !== this.hoverKind) {
        this.hoverKind = nextHover;
        this.updateCursor();
      }
      return;
    }

    if (this.drag.id !== e.pointerId) return;

    const { sx, sy, along } = this.pointerCoords(e);
    const now = performance.now();

    if (this.drag.kind === 'pan') {
      const dx = sx - this.drag.lastX;
      const dy = sy - this.drag.lastY;
      const dt = Math.max(0.004, (now - this.drag.lastTime) / 1000);
      const stepPx = Math.hypot(dx, dy);

      if (stepPx > 0.1) {
        this.camera.panByScreenDelta(dx, dy, s);
        const ppm = Math.max(1, this.camera.pixelsPerMeter);
        const instVx = -(dx / ppm) / dt;
        const instVy = (dy / ppm) / dt;
        this.drag.vxMs = this.drag.vxMs * 0.45 + instVx * 0.55;
        this.drag.vyMs = this.drag.vyMs * 0.45 + instVy * 0.55;
        this.drag.movedPx += stepPx;

        const pad = this.camera.getLaunchpadView();
        const movedFromPadPx = Math.hypot(
          (this.camera.x - pad.x) * ppm,
          (this.camera.y - pad.y) * ppm
        );
        this.minimap.recordPanMotion(dt, stepPx, movedFromPadPx, this.viewportWidth);
      }

      this.drag.lastX = sx;
      this.drag.lastY = sy;
      this.drag.lastTime = now;
    } else if (this.drag.kind === 'minimap') {
      this.minimap.keepAlive();
      const worldPt = this.minimap.screenToWorld(sx, sy, this.viewportWidth, this.camera, s);
      this.camera.jumpToWorld(worldPt.x - this.drag.miniOffsetX, worldPt.y, s);
    } else if (this.drag.kind === 'angle') {
      this.applyAngleFromPointer(e);
    } else if (this.drag.kind === 'water') {
      const { span, surface } = this.geometry(s);
      const ratio =
        s.launchParams.fillRatio + (along - this.drag.offset - surface) / Math.max(1, span);
      this.actions.setFillRatio(clamp(Math.round(ratio * 100) / 100, 0, 0.8));
    } else if (this.drag.kind === 'pressure') {
      this.applyPressureFromPointer(sx, sy, s);
    }
  }

  private up(e: PointerEvent): void {
    if (this.drag?.id !== e.pointerId) return;
    const ended = this.drag;
    this.drag = undefined;

    if (ended.kind === 'pan' && ended.movedPx > 4) {
      const staleMs = performance.now() - ended.lastTime;
      if (staleMs < 90) {
        this.camera.setPanVelocity(ended.vxMs, ended.vyMs);
      } else {
        this.camera.setPanVelocity(0, 0);
      }
      // Prevent accidental double-tap trigger after a real drag
      this.lastBlankTap = { time: 0, x: 0, y: 0 };
    }

    this.updateCursor();
  }

  private onDblClick(e: MouseEvent): void {
    const s = this.snapshot;
    if (!s || s.phase !== 'launchpad' || s.isQuickPumping) return;
    const hit = this.hitTestControl(e, s);
    if (!hit) {
      this.camera.returnToLaunchpad();
      this.minimap.hide(false);
    }
  }

  private onWheel(e: WheelEvent): void {
    const s = this.snapshot;
    if (!s || s.phase !== 'launchpad' || s.isQuickPumping) return;
    e.preventDefault();

    // Support both trackpad horizontal swipe (deltaX) and standard mouse wheel horizontal pan
    const hasX = Math.abs(e.deltaX) > 0.5;
    const hasY = Math.abs(e.deltaY) > 0.5;
    const panScreenDx = hasX ? -e.deltaX : -e.deltaY;
    const panScreenDy = hasX && hasY ? -e.deltaY * 0.55 : 0;

    if (Math.abs(panScreenDx) < 0.2 && Math.abs(panScreenDy) < 0.2) return;

    this.camera.panByScreenDelta(panScreenDx * 0.85, panScreenDy * 0.85, s);
    const ppm = Math.max(1, this.camera.pixelsPerMeter);
    this.camera.addPanImpulse((-panScreenDx * 1.4) / ppm, (panScreenDy * 1.1) / ppm, s);

    const pad = this.camera.getLaunchpadView();
    const movedFromPadPx = Math.hypot(
      (this.camera.x - pad.x) * ppm,
      (this.camera.y - pad.y) * ppm
    );
    this.minimap.recordPanMotion(
      0.22,
      Math.hypot(panScreenDx, panScreenDy),
      movedFromPadPx,
      this.viewportWidth
    );
  }

  setup(
    s: SimSnapshot,
    origin: ScreenPoint,
    padGround: ScreenPoint,
    ppm: number,
    viewportWidth: number,
    viewportHeight: number
  ): number {
    this.origin = origin;
    this.padGround = padGround;
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    // Shrink bottle on launchpad to ~2.5m ruler width
    this.padLengthPx = Math.max(64, Math.min(92, ppm * 2.5));

    if (s.isQuickPumping) this.cancel();
    else this.snapshot = s;

    return this.padLengthPx / s.resolvedLoadout.bottle.lengthM;
  }

  // RocketRenderer uses a centered local frame; keep its nozzle seated on the stand.
  center(ctx: CanvasRenderingContext2D): void {
    ctx.translate(this.padLengthPx / 2, 0);
  }

  // Waterline drag grab ears in bottle local frame
  drawSurface(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    const { surface, radius } = this.geometry(s);
    const active = this.drag?.kind === 'water' || this.hoverKind === 'water';

    ctx.save();
    ctx.translate(surface - this.padLengthPx / 2, 0);

    // Subtle waterline meniscus highlight across bottle
    ctx.strokeStyle = '#E0F2FE';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -radius + 1);
    ctx.lineTo(0, radius - 1);
    ctx.stroke();

    // Yellow tape grab ears protruding from both sides of the bottle
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.fillStyle = TAPE_YELLOW;
    const earW = active ? 9 : 7;
    const earH = active ? 8 : 6.5;
    for (const side of [-1, 1]) {
      const cy = side * (radius + earH * 0.5 + 1);
      ctx.beginPath();
      ctx.roundRect(-earW * 0.5, cy - earH * 0.5, earW, earH, 2);
      ctx.fill();
      ctx.stroke();
    }

    if (active) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.roundRect(-12, -(radius + 13), 24, (radius + 13) * 2, 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Restored launchpad aim guide: dashed arc, angle scale ticks, ray, draggable handle dot & live readout
  drawAimGuide(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    const origin = this.origin;
    const r = this.getAimRadius();
    const angleDeg = Math.round(s.launchParams.angleDeg);
    const angleRad = (s.launchParams.angleDeg * Math.PI) / 180;
    const active = this.drag?.kind === 'angle' || this.hoverKind === 'angle';

    const startRad = (-85 * Math.PI) / 180;
    const endRad = (-15 * Math.PI) / 180;

    ctx.save();

    // 1. Dashed aim arc (15 deg to 85 deg)
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.42)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, r, startRad, endRad);
    ctx.stroke();
    ctx.setLineDash([]);

    // 2. Angle scale ticks & degree labels
    ctx.font = '600 10px "Bahnschrift", "Segoe UI", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const deg of [15, 30, 45, 60, 75, 85]) {
      const a = (-deg * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const isMajor = deg % 15 === 0;
      const inner = r - (isMajor ? 6 : 4);
      const outer = r + (isMajor ? 4 : 3);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = isMajor ? 1.6 : 1.2;
      ctx.beginPath();
      ctx.moveTo(origin.x + cos * inner, origin.y + sin * inner);
      ctx.lineTo(origin.x + cos * outer, origin.y + sin * outer);
      ctx.stroke();

      if (deg === 30 || deg === 45 || deg === 60 || deg === 75) {
        ctx.fillStyle = MUTED;
        ctx.fillText(`${deg}°`, origin.x + cos * (r + 16), origin.y + sin * (r + 16));
      }
    }

    // 3. Aim ray extending cleanly outside the rocket nose out to the handle
    const rayStartR = this.padLengthPx + 6;
    const tipX = origin.x + Math.cos(angleRad) * r;
    const tipY = origin.y - Math.sin(angleRad) * r;
    ctx.strokeStyle = AIM_ORANGE;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(
      origin.x + Math.cos(angleRad) * rayStartR,
      origin.y - Math.sin(angleRad) * rayStartR
    );
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4. Draggable handle dot (+ hover/drag halo)
    if (active) {
      ctx.strokeStyle = TAPE_YELLOW;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(tipX, tipY, 13, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = AIM_ORANGE;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tipX, tipY, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(tipX - 2, tipY - 2, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // 5. Real-time angle readout pill following handle
    const label = `${angleDeg}°`;
    ctx.font = '700 13px "Bahnschrift", "Segoe UI", monospace';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 14;
    const pillH = 22;
    const px = tipX + 14;
    const py = tipY - pillH * 0.5;

    ctx.fillStyle = 'rgba(30, 41, 59, 0.25)';
    ctx.beginPath();
    ctx.roundRect(px + 2, py + 2, pillW, pillH, 5);
    ctx.fill();

    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + pillW * 0.5, py + pillH * 0.5 + 0.5);

    ctx.restore();
  }

  // Underground direct-drag circular pressure gauge embedded in soil directly below launchpad
  drawUndergroundGauge(ctx: CanvasRenderingContext2D, s: SimSnapshot): void {
    const gc = this.getGaugeCenter();
    const { pSafeBar, pBurstBar } = s.evaluation;
    const chem = (s.effectivePressureBar ?? s.currentPressureBar) - s.currentPressureBar;
    const shownP =
      chem + (s.isQuickPumping ? s.currentPressureBar : s.launchParams.targetPressureBar);

    const span = Math.max(0.1, pBurstBar - 1.0);
    const valToAng = (v: number) =>
      GAUGE_START_ANG + clamp((v - 1.0) / span, 0, 1) * GAUGE_SWEEP_ANG;

    const safeAng = valToAng(pSafeBar);
    const curAng = valToAng(shownP);
    const inRed = shownP > pSafeBar;
    const isHigh = !inRed && shownP >= pSafeBar * 0.85;
    const over = inRed
      ? clamp((shownP - pSafeBar) / Math.max(0.01, pBurstBar - pSafeBar), 0, 1)
      : 0;
    const burstPct = inRed ? Math.round(over * over * 100) : 0;
    const active = this.drag?.kind === 'pressure' || this.hoverKind === 'pressure';

    ctx.save();
    ctx.translate(gc.x, gc.y);

    // 1. Soil recessed shadow (offset +2px down, rgba(30,41,59,0.45))
    ctx.fillStyle = 'rgba(30, 41, 59, 0.45)';
    ctx.beginPath();
    ctx.arc(0, 2, GAUGE_OUTER_R + 3, 0, Math.PI * 2);
    ctx.fill();

    // 2. Hover / Drag yellow dashed halo around outer bezel
    if (active) {
      ctx.save();
      ctx.strokeStyle = TAPE_YELLOW;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, GAUGE_OUTER_R + 5.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Matte old-brass outer bezel (6px, #D6C7A9, 2px #1E293B stroke)
    ctx.fillStyle = '#D6C7A9';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, GAUGE_OUTER_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 4 rivets on bezel
    const rivetR = GAUGE_OUTER_R - GAUGE_BEZEL_W * 0.5;
    for (const deg of [45, 135, 225, 315]) {
      const a = (deg * Math.PI) / 180;
      const rx = Math.cos(a) * rivetR;
      const ry = Math.sin(a) * rivetR;
      ctx.fillStyle = MUTED;
      ctx.beginPath();
      ctx.arc(rx, ry, 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.arc(rx - 0.5, ry - 0.5, 0.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Warm paper dial face (#F7F4EC)
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, GAUGE_DIAL_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 5. Safe recommended outer arc (4px #6EE7B7)
    const safeTrackR = GAUGE_DIAL_R - 5;
    ctx.strokeStyle = MINT_SAFE;
    ctx.lineWidth = 4;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(0, 0, safeTrackR, GAUGE_START_ANG, safeAng);
    ctx.stroke();

    // 6. Danger red zone arc band (9px #DC2626 + 45 deg light diagonal stripes)
    const redInnerR = GAUGE_DIAL_R - 11;
    const redOuterR = GAUGE_DIAL_R - 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, redOuterR, safeAng, GAUGE_END_ANG);
    ctx.arc(0, 0, redInnerR, GAUGE_END_ANG, safeAng, true);
    ctx.closePath();
    ctx.fillStyle = DANGER_RED;
    ctx.fill();

    // 45-degree light warning hatch inside red arc band
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 1.6;
    for (let k = -GAUGE_DIAL_R * 2; k <= GAUGE_DIAL_R * 2; k += 6) {
      ctx.beginPath();
      ctx.moveTo(k, -GAUGE_DIAL_R);
      ctx.lineTo(k + GAUGE_DIAL_R * 2, GAUGE_DIAL_R);
      ctx.stroke();
    }
    ctx.restore();

    // 7. Dial tick marks around 240 deg arc
    for (let i = 0; i <= 12; i++) {
      const a = GAUGE_START_ANG + (i / 12) * GAUGE_SWEEP_ANG;
      const major = i % 3 === 0;
      const r0 = GAUGE_DIAL_R - (major ? 10 : 6);
      const r1 = GAUGE_DIAL_R - 2;
      ctx.strokeStyle = INK;
      ctx.lineWidth = major ? 1.8 : 1.1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }

    // 8. Bold red-zone threshold milestone line (3px #1E293B)
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(Math.cos(safeAng) * (GAUGE_DIAL_R - 13), Math.sin(safeAng) * (GAUGE_DIAL_R - 13));
    ctx.lineTo(Math.cos(safeAng) * (GAUGE_DIAL_R - 1), Math.sin(safeAng) * (GAUGE_DIAL_R - 1));
    ctx.stroke();

    // 9. Unit label upper-center ("bar")
    ctx.fillStyle = MUTED;
    ctx.font = '600 11px "Bahnschrift", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('bar', 0, -11);

    // Subtle hint inside bottom open sector
    ctx.fillStyle = inRed ? DANGER_RED : MUTED;
    ctx.font = '700 10px "Bahnschrift", "Segoe UI", sans-serif';
    ctx.fillText(inRed ? '红区' : '拖动调压', 0, 21);

    // 10. Pointed solid #1E293B needle
    ctx.save();
    ctx.rotate(curAng);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(-7, -2.5);
    ctx.lineTo(GAUGE_DIAL_R - 7, 0);
    ctx.lineTo(-7, 2.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 11. Center yellow tape pivot cap (#FACC15, 1.5px #1E293B stroke)
    ctx.fillStyle = TAPE_YELLOW;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 12. Paper readout tag below gauge (gap 7px, centered tape, live X.X / Y.YY bar · 爆瓶风险 Z%)
    const numText = shownP.toFixed(1);
    const midText = ` / ${pBurstBar.toFixed(2)} bar · `;
    const riskText = `爆瓶风险 ${burstPct}%`;

    const fontNum = '700 18px "Bahnschrift", "Segoe UI", monospace';
    const fontUnit = '600 12px "Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif';
    const fontRisk = '700 12px "Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif';

    ctx.font = fontNum;
    const wNum = ctx.measureText(numText).width;
    ctx.font = fontUnit;
    const wMid = ctx.measureText(midText).width;
    ctx.font = fontRisk;
    const wRisk = ctx.measureText(riskText).width;

    const padL = 12;
    const dotSpace = 14;
    const padR = inRed ? 15 : 12;
    const tagW = Math.ceil(padL + dotSpace + wNum + wMid + wRisk + padR);
    const tagH = 30;
    const tagX = -tagW * 0.5;
    const tagY = GAUGE_OUTER_R + 7;

    // Hard offset shadow (2px 2px 0 rgba(30,41,59,0.28))
    ctx.fillStyle = 'rgba(30, 41, 59, 0.28)';
    ctx.beginPath();
    ctx.roundRect(tagX + 2, tagY + 2, tagW, tagH, 4);
    ctx.fill();

    // Warm paper body (#F7F4EC, 1.5px #1E293B stroke, 4px radius)
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 4);
    ctx.fill();

    // Right-edge 3px vermilion vertical accent bar when in red zone
    if (inRed) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(tagX, tagY, tagW, tagH, 4);
      ctx.clip();
      ctx.fillStyle = DANGER_RED;
      ctx.fillRect(tagX + tagW - 4, tagY, 4, tagH);
      ctx.restore();
    }

    // Re-stroke tag border
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 4);
    ctx.stroke();

    // Top-center semi-transparent yellow tape piece
    ctx.fillStyle = 'rgba(250, 204, 21, 0.78)';
    ctx.fillRect(-15, tagY - 4, 30, 7);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(-15, tagY - 4, 30, 7);

    // Status color dot
    const dotColor = inRed ? DANGER_RED : isHigh ? TAPE_YELLOW : MINT_SAFE;
    const cy = tagY + tagH * 0.5;
    ctx.fillStyle = dotColor;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(tagX + padL + 4, cy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Text segments
    let cursorX = tagX + padL + dotSpace;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.font = fontNum;
    ctx.fillStyle = inRed ? DANGER_RED : INK;
    ctx.fillText(numText, cursorX, cy + 0.5);
    cursorX += wNum;

    ctx.font = fontUnit;
    ctx.fillStyle = MUTED;
    ctx.fillText(midText, cursorX, cy + 1);
    cursorX += wMid;

    ctx.font = fontRisk;
    ctx.fillStyle = inRed ? DANGER_RED : MUTED;
    ctx.fillText(riskText, cursorX, cy + 1);

    ctx.restore();
  }
}
