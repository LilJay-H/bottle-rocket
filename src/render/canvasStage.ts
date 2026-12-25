import type { GameActions, SimSnapshot } from '../types/contracts';
import { Camera2D } from './camera2d';
import { EffectsManager } from './effectsManager';
import { RocketRenderer } from './rocketRenderer';
import { WorldRenderer } from './worldRenderer';

/**
 * Full-bleed Canvas 2D stage for Launchpad, Flight, and Result phases.
 * Strictly read-only on SimSnapshot; mouse drag only emits GameActions.setAngle.
 */
export class CanvasStage {
  readonly camera = new Camera2D();
  readonly worldRenderer = new WorldRenderer();
  readonly rocketRenderer = new RocketRenderer();
  readonly effects = new EffectsManager();

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly actions: GameActions;
  private animTime = 0;
  private draggingAngle = false;
  private lastPhase = '';

  constructor(canvas: HTMLCanvasElement, actions: GameActions) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to acquire 2D canvas context');
    this.ctx = ctx;
    this.actions = actions;

    this.bindPointerEvents();
  }

  private bindPointerEvents(): void {
    const updateAngleFromPointer = (clientX: number, clientY: number) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const world = this.camera.screenToWorld(sx, sy);
      const dx = Math.max(0.05, world.x);
      const dy = Math.max(0.05, world.y - 0.25);
      const deg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
      this.actions.setAngle(deg);
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.lastPhase !== 'launchpad') return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const padScreen = this.camera.worldToScreen(0, 0.25);
      const dist = Math.hypot(sx - padScreen.x, sy - padScreen.y);
      if (dist < 180) {
        this.draggingAngle = true;
        this.canvas.setPointerCapture(e.pointerId);
        updateAngleFromPointer(e.clientX, e.clientY);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.draggingAngle) return;
      updateAngleFromPointer(e.clientX, e.clientY);
    });

    const endDrag = () => {
      this.draggingAngle = false;
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }

  resize(): { width: number; height: number } {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(320, Math.floor(rect.width));
    const height = Math.max(240, Math.floor(rect.height));

    if (
      this.canvas.width !== Math.floor(width * dpr) ||
      this.canvas.height !== Math.floor(height * dpr)
    ) {
      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.camera.setViewport(width, height);
    return { width, height };
  }

  render(snapshot: SimSnapshot, dt: number): void {
    this.animTime += dt;
    const { width, height } = this.resize();

    if (this.lastPhase !== snapshot.phase) {
      if (snapshot.phase === 'launchpad') {
        this.effects.reset();
        this.camera.resetToLaunchpad();
      }
      this.lastPhase = snapshot.phase;
    }

    if (snapshot.frameEvents.length > 0) {
      this.effects.consumeEvents(snapshot.frameEvents);
    }

    this.camera.update(snapshot, dt);
    this.effects.update(snapshot, dt);

    const shake = this.effects.getShakeOffset(this.animTime);

    this.ctx.save();
    this.ctx.translate(shake.x, shake.y);

    // Draw world
    this.worldRenderer.drawWorld(
      this.ctx,
      this.camera,
      snapshot,
      width,
      height,
      this.animTime
    );

    // Draw rocket (unless completely burst)
    if (!snapshot.burstOccurred) {
      const rocketY = snapshot.phase === 'launchpad' ? 0.25 : snapshot.y + 0.18;
      const pos = this.camera.worldToScreen(snapshot.x, rocketY);
      const { bottle } = snapshot.resolvedLoadout;
      const inRedZone = (snapshot.effectivePressureBar ?? snapshot.currentPressureBar) > snapshot.evaluation.pSafeBar;
      const overRatio = inRedZone
        ? ((snapshot.effectivePressureBar ?? snapshot.currentPressureBar) - snapshot.evaluation.pSafeBar) /
          Math.max(1e-6, snapshot.evaluation.pBurstBar - snapshot.evaluation.pSafeBar)
        : 0;

      // Minimum visual size so rocket remains clearly readable when zoomed out at 550m
      const minScale = 46 / bottle.lengthM;
      const scalePxPerM = Math.max(minScale, this.camera.pixelsPerMeter * 2.4);

      this.ctx.save();
      this.ctx.translate(pos.x, pos.y);
      this.ctx.rotate(-snapshot.theta);
      this.rocketRenderer.drawRocketLocal(this.ctx, {
        resolved: snapshot.resolvedLoadout,
        waterRatio: snapshot.waterRatio,
        wetness: snapshot.wetness,
        fluid: snapshot.diy?.propellantId,
        finBroken: snapshot.finBroken,
        isSplit: snapshot.isSplit,
        stageDeployed: snapshot.stageDeployed,
        pitchInput: snapshot.pitchInput,
        inRedZone: snapshot.phase === 'launchpad' && inRedZone,
        overRatio,
        noseCrumpled: snapshot.noseCrumpled,
        scalePxPerM,
        animTime: this.animTime,
      });
      this.ctx.restore();
    }

    // Draw particles & floating banners
    this.effects.draw(this.ctx, this.camera, width);

    this.ctx.restore();
  }
}
