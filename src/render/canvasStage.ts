import { PadControls } from './padControls';
import type { GameActions, SimSnapshot } from '../types/contracts';
import { Camera2D } from './camera2d';
import { EffectsManager } from './effectsManager';
import { MinimapRenderer } from './minimapRenderer';
import { RocketRenderer } from './rocketRenderer';
import { WorldRenderer } from './worldRenderer';

/**
 * Full-bleed Canvas 2D stage for Launchpad, Flight, and Result phases.
 * Strictly read-only on SimSnapshot; pad controls only emit GameActions.
 */
export class CanvasStage {
  readonly camera = new Camera2D();
  readonly worldRenderer = new WorldRenderer();
  readonly rocketRenderer = new RocketRenderer();
  readonly effects = new EffectsManager();
  readonly minimap = new MinimapRenderer();

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  readonly pad: PadControls;
  private animTime = 0;
  private lastPhase = '';

  constructor(canvas: HTMLCanvasElement, actions: GameActions) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to acquire 2D canvas context');
    this.ctx = ctx;
    this.pad = new PadControls(canvas, actions, this.camera, this.minimap);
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
    const onPad = snapshot.phase === 'launchpad';
    if (!onPad) {
      this.pad.cancel();
      this.minimap.hide(true);
    }
    this.animTime += dt;
    const { width, height } = this.resize();

    if (this.lastPhase !== snapshot.phase) {
      if (snapshot.phase === 'launchpad') {
        this.effects.reset();
        this.camera.resetToLaunchpad();
        this.minimap.hide(true);
      }
      this.lastPhase = snapshot.phase;
    }

    if (snapshot.frameEvents.length > 0) {
      this.effects.consumeEvents(snapshot.frameEvents);
    }

    if (onPad && snapshot.isQuickPumping) {
      this.minimap.hide(false);
    }

    this.camera.update(snapshot, dt);
    this.effects.update(snapshot, dt);
    if (onPad) {
      this.pad.tickPanHold(dt);
      this.minimap.update(dt, this.pad.isPanningOrMinimap(), this.camera, width);
    }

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
      const padGround = this.camera.worldToScreen(0, 0);
      const { bottle } = snapshot.resolvedLoadout;
      const inRedZone = (snapshot.effectivePressureBar ?? snapshot.currentPressureBar) > snapshot.evaluation.pSafeBar;
      const overRatio = inRedZone
        ? ((snapshot.effectivePressureBar ?? snapshot.currentPressureBar) - snapshot.evaluation.pSafeBar) /
          Math.max(1e-6, snapshot.evaluation.pBurstBar - snapshot.evaluation.pSafeBar)
        : 0;

      // Minimum visual size so rocket remains clearly readable when zoomed out at 550m
      const minScale = 46 / bottle.lengthM;
      const scalePxPerM = onPad
        ? this.pad.setup(snapshot, pos, padGround, this.camera.pixelsPerMeter, width, height)
        : Math.max(minScale, this.camera.pixelsPerMeter * 2.4);

      this.ctx.save();
      this.ctx.translate(pos.x, pos.y);
      this.ctx.rotate(-snapshot.theta);
      if (onPad) this.pad.center(this.ctx);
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
        showPadGuides: onPad,
      });
      if (onPad) this.pad.drawSurface(this.ctx, snapshot);
      this.ctx.restore();

      if (onPad) {
        this.pad.drawAimGuide(this.ctx, snapshot);
        this.pad.drawUndergroundGauge(this.ctx, snapshot);
      }
    }

    // Draw particles & floating banners
    this.effects.draw(this.ctx, this.camera, width);

    this.ctx.restore();

    // Screen-space top-right translucent minimap (unaffected by shake/pan)
    if (onPad) {
      this.minimap.draw(this.ctx, this.camera, snapshot, width, this.pad.isMinimapActive());
    }

    // Lightweight read-only telemetry attributes on canvas for deterministic QA checks
    this.canvas.dataset.camX = this.camera.x.toFixed(2);
    this.canvas.dataset.camY = this.camera.y.toFixed(2);
    this.canvas.dataset.freePan = this.camera.freePanActive ? '1' : '0';
    this.canvas.dataset.minimapOpacity = this.minimap.opacity.toFixed(2);
  }
}
