import type { GameActions, SimSnapshot } from '../types/contracts';
import type { ScreenPoint } from './camera2d';

const ink = '#1E293B';
const length = 224;
const strokeMs = 320;

export class PadControls {
  private snapshot?: SimSnapshot;
  private origin = { x: 0, y: 0 };
  private drag?: { id: number; kind: 'pump' | 'water' | 'angle'; offset: number };
  private pump?: { source: string; timer: number; start: number };

  constructor(private canvas: HTMLCanvasElement, private actions: GameActions) {
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    const release = (e: PointerEvent) => {
      if (this.drag?.id !== e.pointerId) return;
      this.drag = undefined;
      this.stopPump('canvas');
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('lostpointercapture', release);
    window.addEventListener('blur', () => this.cancel());
  }

  cancel() {
    this.drag = undefined;
    this.stopPump();
    this.snapshot = undefined;
  }

  startPump(source: string) {
    const s = this.snapshot;
    if (!s || this.pump || s.currentPressureBar >= s.evaluation.pBurstBar) return;
    this.actions.pumpOnce();
    this.pump = {
      source, start: performance.now(),
      timer: window.setInterval(() => this.actions.pumpOnce(), strokeMs),
    };
  }

  stopPump(source?: string) {
    if (!this.pump || (source && source !== this.pump.source)) return;
    clearInterval(this.pump.timer);
    this.pump = undefined;
  }

  private local(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left - this.origin.x;
    const y = e.clientY - rect.top - this.origin.y;
    const angle = this.snapshot!.theta;
    const along = x * Math.cos(angle) - y * Math.sin(angle);
    const across = x * Math.sin(angle) + y * Math.cos(angle);
    return { x, y, along, across };
  }

  private geometry(s: SimSnapshot) {
    const bottle = s.resolvedLoadout.bottle;
    const [min, max] = bottle.waterRange;
    const span = (max - min) * length;
    const surface = min * length + span * s.launchParams.fillRatio;
    return { span, surface, radius: length * bottle.diameterM / bottle.lengthM / 2 };
  }

  private down(e: PointerEvent) {
    const s = this.snapshot;
    if (!s || this.drag || e.button !== 0) return;
    const { x, y, along, across } = this.local(e);
    const { surface, radius } = this.geometry(s);
    if (Math.abs(x - this.pumpX) <= 46 && y >= -136 && y <= 10) {
      this.drag = { id: e.pointerId, kind: 'pump', offset: 0 };
      this.startPump('canvas');
    } else if (Math.abs(along - surface) <= 14 && Math.abs(across) <= radius + 16) {
      this.drag = { id: e.pointerId, kind: 'water', offset: along - surface };
    } else if (Math.hypot(x, y) < 180 || (along < length && along > 0 && Math.abs(across) < radius)) {
      this.drag = { id: e.pointerId, kind: 'angle', offset: 0 };
      this.move(e);
    } else return;
    this.canvas.setPointerCapture(e.pointerId);
  }

  private move(e: PointerEvent) {
    const s = this.snapshot;
    if (!s || this.drag?.id !== e.pointerId) return;
    const { x, y, along } = this.local(e);
    if (this.drag.kind === 'angle') {
      this.actions.setAngle(Math.round(Math.atan2(Math.max(0.05, -y), Math.max(0.05, x)) * 180 / Math.PI));
    } else if (this.drag.kind === 'water') {
      const { span, surface } = this.geometry(s);
      const ratio = s.launchParams.fillRatio + (along - this.drag.offset - surface) / span;
      this.actions.setFillRatio(Math.round(ratio * 100) / 100);
    }
  }

  setup(s: SimSnapshot, origin: ScreenPoint) {
    this.origin = origin;
    if (s.isQuickPumping) this.cancel();
    else this.snapshot = s;
    if (s.currentPressureBar >= s.evaluation.pBurstBar) this.stopPump();
    return length / s.resolvedLoadout.bottle.lengthM;
  }

  // RocketRenderer uses a centred local frame. Keep its nozzle on the stand.
  center(ctx: CanvasRenderingContext2D) {
    ctx.translate(length / 2, 0);
  }

  drawSurface(ctx: CanvasRenderingContext2D, s: SimSnapshot) {
    const { surface, radius } = this.geometry(s);
    ctx.save();
    ctx.translate(surface - length / 2, 0);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.fillStyle = 'white';
    ctx.fillRect(-2, -radius, 4, radius * 2);
    ctx.fillStyle = '#FACC15';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.roundRect(-10, side * radius - 6, 20, 12, 3);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  private get pumpX() {
    return Math.min(334, this.canvas.clientWidth - this.origin.x - 58);
  }

  drawPump(ctx: CanvasRenderingContext2D, s: SimSnapshot) {
    ctx.save();
    ctx.translate(this.origin.x + this.pumpX, this.origin.y);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    const box = (x: number, y: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 5);
      ctx.fill();
      ctx.stroke();
    };
    const phase = this.pump ? ((performance.now() - this.pump.start) % strokeMs) / strokeMs : 0;
    const dy = 36 * Math.min(phase / 0.625, (1 - phase) / 0.375);
    box(-5, -120 + dy, 10, 60, '#CBD5E1');
    box(-39, -130 + dy, 78, 17, '#FACC15');
    box(-15, -72, 30, 72, '#F97316');
    box(-42, -5, 84, 12, '#64748B');
    ctx.fillStyle = ink;
    ctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('按住打气 [P]', 0, 31);

    ctx.translate(-108, -7);
    const p = s.effectivePressureBar ?? s.currentPressureBar;
    const { pSafeBar, pBurstBar } = s.evaluation;
    const angle = (value: number) => Math.PI * (1 + Math.min(1, Math.max(0, (value - 1) / (pBurstBar - 1))));
    ctx.beginPath();
    ctx.arc(0, 0, 55, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = '#F7F4EC';
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 47, angle(pSafeBar), Math.PI * 2);
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = ink;
    for (let i = 0; i <= 10; i++) {
      ctx.save();
      ctx.rotate(Math.PI * (1 + i / 10));
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(i % 5 ? 45 : 39, 0);
      ctx.lineTo(51, 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(41 * Math.cos(angle(p)), 41 * Math.sin(angle(p)));
    ctx.stroke();
    ctx.fillStyle = p > pSafeBar ? '#B91C1C' : ink;
    ctx.fillText(p.toFixed(1) + ' bar', 0, 23);
    ctx.restore();
  }
}
