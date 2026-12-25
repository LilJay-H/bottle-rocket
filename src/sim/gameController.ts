import {
  PARTS_BY_ID,
  PHYSICS_CONSTANTS,
  resolveLoadout,
} from '../catalog';
import {
  buildRunResult,
  canDeployStage2Now,
  clamp,
  classifyStability,
  deriveStreamSeed,
  evaluateLoadout,
  initFlight,
  RNG_DOMAIN_FLIGHT,
  runHeadlessFlight,
  sanitizeLaunchParams,
  stepPhysics,
} from '../physics';
import type { FlightState } from '../physics';
import { createDefaultSave, SaveStore } from '../storage';
import type { SaveData, StorageLike } from '../storage';
import type {
  AnyPart,
  BottleRocketQA,
  EconomyState,
  GameActions,
  GameEvent,
  LoadoutEvaluation,
  PartSlot,
  QAOverrides,
  RunResult,
  SimPhase,
  SimSnapshot,
  TrajectoryPoint,
  WeatherKind,
  WeatherProfile,
} from '../types/contracts';
import {
  createStandardCalmWeather,
  generateWeatherProfile,
  isValidWeatherExperiment,
} from '../weather';

const C = PHYSICS_CONSTANTS;
const RAD2DEG = 180 / Math.PI;
const BURST_PRESENTATION_DELAY = 0.65;

export interface GameControllerOptions {
  storage?: StorageLike | null;
  seed?: number;
  windOverride?: number | null;
  unlockAll?: boolean;
  onChange?: (snapshot: SimSnapshot) => void;
}

export class GameController implements GameActions {
  private readonly store: SaveStore;
  private readonly unlockAll: boolean;
  private readonly listeners = new Set<(snapshot: SimSnapshot) => void>();

  private saveData: SaveData;
  private phase: SimPhase = 'workshop';
  private activeSlot: PartSlot = 'bottle';
  private hoverPartId: string | null = null;

  private overrides: {
    seed: number;
    windSpeed: number | null;
    burstRoll: number | null;
    splitRoll: number | null;
    splitTimeRoll: number | null;
    timeScale: number;
    weatherPreset: WeatherKind | null;
    weatherOverride: Partial<WeatherProfile> | null;
  };

  // Launchpad state
  private currentPressureBar: number;
  private isQuickPumping = false;
  private pumpStartPressureBar = 1.0;
  private pumpElapsed = 0;
  private warnedRedZone = false;
  private windNoticePending = false;

  // Flight state
  private flight: FlightState | null = null;
  private accumulator = 0;
  private pitchInput: -1 | 0 | 1 = 0;
  private pendingStage2Press = false;
  private burstDelayTimer = 0;
  private waitingBurstResult = false;
  private trailSampleTick = 0;
  private currentTrail: TrajectoryPoint[] = [];

  // Telemetry & events
  private lastResult: RunResult | null = null;
  private runEvents: GameEvent[] = [];
  private frameEvents: GameEvent[] = [];
  private fps = 60;
  private cachedSnapshot: SimSnapshot | null = null;

  constructor(options: GameControllerOptions = {}) {
    this.store = new SaveStore(options.storage);
    this.unlockAll = Boolean(options.unlockAll);
    this.saveData = this.store.load(this.unlockAll);

    const seed = options.seed ?? 12345;
    this.overrides = {
      seed,
      windSpeed: options.windOverride ?? null,
      burstRoll: null,
      splitRoll: null,
      splitTimeRoll: null,
      timeScale: 1,
      weatherPreset: null,
      weatherOverride: null,
    };

    this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;

    if (options.onChange) {
      this.listeners.add(options.onChange);
    }
  }

  subscribe(listener: (snapshot: SimSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    this.cachedSnapshot = null;
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      fn(snap);
    }
  }

  private persist(): void {
    this.store.save(this.saveData);
  }

  private getActiveWeather(): WeatherProfile {
    const windowIndex =
      this.saveData.launchCount < C.FREE_CALM_FLIGHTS
        ? 0
        : Math.max(1, this.saveData.weatherWindowIndex);

    const hasWindOverride = this.overrides.windSpeed !== null;
    const hasPresetOverride = this.overrides.weatherPreset !== null;
    const hasFieldOverride = this.overrides.weatherOverride !== null;

    if (!hasWindOverride && !hasPresetOverride && !hasFieldOverride) {
      if (windowIndex === 0) {
        return createStandardCalmWeather(0);
      }
      return generateWeatherProfile(
        this.overrides.seed,
        windowIndex,
        this.saveData.bestDistance
      );
    }

    const windPatch: Partial<WeatherProfile> = hasWindOverride
      ? {
          windGroundMs: this.overrides.windSpeed!,
          windUpperMs: this.overrides.windSpeed!,
          gustAmpMs: 0,
        }
      : {};

    return generateWeatherProfile(
      this.overrides.seed,
      hasPresetOverride && windowIndex === 0 ? 1 : windowIndex,
      this.saveData.bestDistance,
      {
        preset: this.overrides.weatherPreset ?? undefined,
        ...(this.overrides.weatherOverride ?? {}),
        ...windPatch,
      }
    );
  }

  private getNextWeatherHint(): WeatherKind {
    const nextIdx =
      this.saveData.launchCount < C.FREE_CALM_FLIGHTS
        ? 1
        : Math.max(1, this.saveData.weatherWindowIndex) + 1;
    return generateWeatherProfile(
      this.overrides.seed,
      nextIdx,
      this.saveData.bestDistance
    ).kind;
  }

  private prepareLaunchpadWind(): void {
    if (
      this.overrides.windSpeed === null &&
      this.saveData.launchCount >= C.FREE_CALM_FLIGHTS &&
      !this.saveData.windIntroduced
    ) {
      this.saveData.windIntroduced = true;
      this.saveData.weatherWindowIndex = Math.max(1, this.saveData.weatherWindowIndex);
      this.saveData.weatherValidFlightsInWindow = 0;
      const active = this.getActiveWeather();
      this.saveData.currentWindSpeed = active.windGroundMs;
      this.windNoticePending = true;
      this.persist();
    }
  }

  // --- GameActions ---

  selectSlot(slot: PartSlot): void {
    if (this.activeSlot === slot) return;
    this.activeSlot = slot;
    this.hoverPartId = null;
    this.emitChange();
  }

  setHoverPart(partId: string | null): void {
    if (this.hoverPartId === partId) return;
    this.hoverPartId = partId;
    this.emitChange();
  }

  buyPart(partId: string): boolean {
    const part = PARTS_BY_ID[partId];
    if (!part) return false;
    if (this.saveData.unlockedIds.includes(partId)) {
      return this.equipPart(partId);
    }
    if (this.saveData.money < part.price) return false;

    this.saveData.money -= part.price;
    this.saveData.unlockedIds = [...this.saveData.unlockedIds, partId];
    this.applyEquip(part);
    this.persist();
    this.emitChange();
    return true;
  }

  equipPart(partId: string): boolean {
    const part = PARTS_BY_ID[partId];
    if (!part) return false;
    if (!this.saveData.unlockedIds.includes(partId)) return false;

    this.applyEquip(part);
    this.persist();
    this.emitChange();
    return true;
  }

  private applyEquip(part: AnyPart): void {
    const prevBottleId = this.saveData.equipped.bottle;
    this.saveData.equipped = {
      ...this.saveData.equipped,
      [part.slot]: part.id,
    };

    // Keep pressure inside the new bottle's valid range; if switching bottle, default safely to pSafeBar if previous was lower or higher
    const resolved = resolveLoadout(this.saveData.equipped);
    if (part.slot === 'bottle' && part.id !== prevBottleId) {
      this.saveData.lastLaunchParams = sanitizeLaunchParams(
        this.saveData.equipped,
        {
          ...this.saveData.lastLaunchParams,
          targetPressureBar: resolved.bottle.pSafeBar,
        }
      );
    } else {
      this.saveData.lastLaunchParams = sanitizeLaunchParams(
        this.saveData.equipped,
        this.saveData.lastLaunchParams
      );
    }
    this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;
  }

  goToLaunchpad(): void {
    this.phase = 'launchpad';
    this.hoverPartId = null;
    this.isQuickPumping = false;
    this.pumpElapsed = 0;
    this.warnedRedZone = false;
    this.flight = null;
    this.waitingBurstResult = false;
    this.currentTrail = [];
    this.frameEvents = [];
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      this.saveData.lastLaunchParams
    );
    this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;
    this.prepareLaunchpadWind();
    this.emitChange();
  }

  goToWorkshop(): void {
    this.phase = 'workshop';
    this.isQuickPumping = false;
    this.flight = null;
    this.waitingBurstResult = false;
    this.pitchInput = 0;
    this.pendingStage2Press = false;
    this.frameEvents = [];
    this.emitChange();
  }

  setAngle(angleDeg: number): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      { ...this.saveData.lastLaunchParams, angleDeg }
    );
    this.persist();
    this.emitChange();
  }

  setFillRatio(fillRatio: number): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      { ...this.saveData.lastLaunchParams, fillRatio }
    );
    this.persist();
    this.emitChange();
  }

  setTargetPressure(pressureBar: number): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    const prev = this.saveData.lastLaunchParams.targetPressureBar;
    const sanitized = sanitizeLaunchParams(this.saveData.equipped, {
      ...this.saveData.lastLaunchParams,
      targetPressureBar: pressureBar,
    });
    this.saveData.lastLaunchParams = sanitized;
    this.currentPressureBar = sanitized.targetPressureBar;

    const { bottle } = resolveLoadout(this.saveData.equipped);
    const inRed = sanitized.targetPressureBar > bottle.pSafeBar;
    const events: GameEvent[] = [];
    if (inRed && prev <= bottle.pSafeBar) {
      const over = clamp(
        (sanitized.targetPressureBar - bottle.pSafeBar) /
          Math.max(1e-6, bottle.pBurstBar - bottle.pSafeBar),
        0,
        1
      );
      events.push({
        type: 'pressurize_warning',
        time: 0,
        pressureBar: sanitized.targetPressureBar,
        overRatio: over,
      });
    }
    this.frameEvents = events;
    this.persist();
    this.emitChange();
  }

  pumpOnce(): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    const { bottle } = resolveLoadout(this.saveData.equipped);
    const stepBar = Math.max(0.25, (bottle.pBurstBar - 1.0) / 14);
    const nextPressure = clamp(
      Math.round((this.saveData.lastLaunchParams.targetPressureBar + stepBar) * 20) / 20,
      C.MIN_PRESSURE_BAR,
      bottle.pBurstBar
    );
    this.saveData.lastLaunchParams = {
      ...this.saveData.lastLaunchParams,
      targetPressureBar: nextPressure,
    };
    this.currentPressureBar = nextPressure;

    const inRedZone = nextPressure > bottle.pSafeBar;
    const events: GameEvent[] = [
      {
        type: 'pressurize_step',
        time: 0,
        pressureBar: nextPressure,
        inRedZone,
      },
    ];
    if (inRedZone) {
      const over = clamp(
        (nextPressure - bottle.pSafeBar) /
          Math.max(1e-6, bottle.pBurstBar - bottle.pSafeBar),
        0,
        1
      );
      events.push({
        type: 'pressurize_warning',
        time: 0,
        pressureBar: nextPressure,
        overRatio: over,
      });
    }
    this.frameEvents = events;
    this.persist();
    this.emitChange();
  }

  startLaunch(skipQuickPump = false): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    this.windNoticePending = false;
    this.persist();

    if (skipQuickPump) {
      this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;
      this.beginFlight();
      return;
    }

    this.isQuickPumping = true;
    this.pumpElapsed = 0;
    this.pumpStartPressureBar = Math.min(
      C.MIN_PRESSURE_BAR,
      this.saveData.lastLaunchParams.targetPressureBar
    );
    this.currentPressureBar = this.pumpStartPressureBar;
    this.warnedRedZone = false;
    this.frameEvents = [
      {
        type: 'pressurize_step',
        time: 0,
        pressureBar: this.currentPressureBar,
        inRedZone: false,
      },
    ];
    this.emitChange();
  }

  triggerSpace(): void {
    if (this.phase === 'launchpad') {
      if (!this.isQuickPumping) {
        this.startLaunch(false);
      }
      return;
    }
    if (this.phase === 'flight' && this.flight && !this.waitingBurstResult) {
      if (canDeployStage2Now(this.flight)) {
        this.pendingStage2Press = true;
      }
      return;
    }
    if (this.phase === 'result') {
      this.retry();
    }
  }

  setPitchInput(input: -1 | 0 | 1): void {
    if (this.pitchInput === input) return;
    this.pitchInput = input;
    this.cachedSnapshot = null;
  }

  skipLanding(): void {
    if (this.phase !== 'flight' || !this.flight) return;

    if (this.waitingBurstResult) {
      this.waitingBurstResult = false;
      this.finalizeFlight('burst');
      return;
    }

    // Fast-forward until settled if airborne, or settle immediately if already on ground
    if (this.flight.onGround || this.flight.firstGroundTime >= 0) {
      this.flight.onGround = true;
      this.flight.y = 0;
      this.flight.vx = 0;
      this.flight.vy = 0;
      this.flight.omega = 0;
      this.flight.settled = true;
      this.flight.stage = 'settled';
      const settleEvent: GameEvent = {
        type: 'settle',
        time: this.flight.t,
        xFinal: this.flight.x,
        reason: 'skipped',
      };
      this.flight.events.push(settleEvent);
      this.runEvents.push(settleEvent);
      this.frameEvents = [settleEvent];
      this.finalizeFlight('skipped');
    } else {
      // Fast-forward remaining flight deterministically
      let guard = 0;
      const maxGuard = Math.ceil(120 * (this.flight.maxFlightTime + 2));
      while (!this.flight.settled && guard < maxGuard) {
        const ev = stepPhysics(
          this.flight,
          { pitchInput: 0, deployStage2: false },
          C.FIXED_DT
        );
        if (ev.length > 0) this.runEvents.push(...ev);
        this.trailSampleTick += 1;
        if (
          (this.trailSampleTick % 4 === 0 || this.flight.settled) &&
          this.currentTrail.length < 400
        ) {
          this.currentTrail.push({
            x: this.flight.x,
            y: this.flight.y,
            theta: this.flight.theta,
            t: this.flight.t,
          });
        }
        guard += 1;
      }
      this.finalizeFlight('skipped');
    }
  }

  retry(): void {
    this.goToLaunchpad();
  }

  dismissWindNotice(): void {
    if (!this.windNoticePending) return;
    this.windNoticePending = false;
    this.emitChange();
  }

  resetSave(): void {
    this.store.clear();
    this.saveData = createDefaultSave(this.unlockAll);
    this.phase = 'workshop';
    this.activeSlot = 'bottle';
    this.hoverPartId = null;
    this.flight = null;
    this.lastResult = null;
    this.currentTrail = [];
    this.runEvents = [];
    this.frameEvents = [];
    this.isQuickPumping = false;
    this.windNoticePending = false;
    this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;
    this.emitChange();
  }

  // --- Simulation Loop ---

  private beginFlight(): void {
    const weather = this.getActiveWeather();
    const runSeed = deriveStreamSeed(
      this.overrides.seed,
      RNG_DOMAIN_FLIGHT,
      this.saveData.launchCount
    );

    const { state, events } = initFlight(
      this.saveData.equipped,
      this.saveData.lastLaunchParams,
      {
        weather,
        seed: runSeed,
        burstRoll: this.overrides.burstRoll,
        splitRoll: this.overrides.splitRoll,
        splitTimeRoll: this.overrides.splitTimeRoll,
        prevBestDistance: this.saveData.bestDistance,
        reachedMilestones: this.saveData.reachedMilestones,
      }
    );

    this.isQuickPumping = false;
    this.pumpElapsed = 0;
    this.phase = 'flight';
    this.flight = state;
    this.accumulator = 0;
    this.pitchInput = 0;
    this.pendingStage2Press = false;
    this.trailSampleTick = 0;
    this.currentTrail = [{ x: state.x, y: state.y, theta: state.theta, t: 0 }];
    this.runEvents = [...events];
    this.frameEvents = [...events];

    if (state.burstOccurred) {
      this.waitingBurstResult = true;
      this.burstDelayTimer = 0;
    } else {
      this.waitingBurstResult = false;
    }

    this.emitChange();
  }

  private finalizeFlight(_reasonOverride?: string): void {
    if (!this.flight) return;
    const f = this.flight;

    const totalRollDeg = f.totalRollRad * RAD2DEG;
    const result = buildRunResult({
      xFinal: f.x,
      peakAltitude: f.peakAltitude,
      peakSpeed: f.peakSpeed,
      peakQ: f.peakQ,
      flightTime: f.t,
      totalRollDeg,
      fillRatio: f.launchParams.fillRatio,
      burstOccurred: f.burstOccurred,
      isSplit: f.isSplit,
      finBroken: f.finBroken,
      prevBestDistance: this.saveData.bestDistance,
      reachedMilestones: this.saveData.reachedMilestones,
      events: f.events,
    });

    this.lastResult = result;
    this.saveData.money += result.rewardBreakdown.total;
    if (result.isNewRecord) {
      this.saveData.bestDistance = result.xFinal;
    }
    if (result.newMilestones.length > 0) {
      const merged = new Set(this.saveData.reachedMilestones);
      for (const m of result.newMilestones) {
        merged.add(m.id);
      }
      this.saveData.reachedMilestones = Array.from(merged);
    }

    this.saveData.launchCount += 1;
    if (!f.burstOccurred) {
      this.saveData.validFlightCount += 1;
      if (this.currentTrail.length >= 2) {
        this.saveData.ghostTrail = [...this.currentTrail];
      }
    }

    // Anti-SL weather window progression: advance every 3 valid experiments (GDD v1.5 §2.2)
    const validWeatherExp = isValidWeatherExperiment({
      burstOccurred: f.burstOccurred,
      fillRatio: f.launchParams.fillRatio,
      flightTime: f.t,
      xFinal: f.x,
    });
    if (
      this.overrides.windSpeed === null &&
      this.saveData.windIntroduced &&
      validWeatherExp
    ) {
      this.saveData.weatherValidFlightsInWindow += 1;
      if (this.saveData.weatherValidFlightsInWindow >= C.WEATHER_WINDOW_FLIGHTS) {
        this.saveData.weatherValidFlightsInWindow = 0;
        this.saveData.weatherWindowIndex =
          Math.max(1, this.saveData.weatherWindowIndex) + 1;
        this.saveData.currentWindSpeed = this.getActiveWeather().windGroundMs;
      }
    }

    this.phase = 'result';
    this.pitchInput = 0;
    this.pendingStage2Press = false;
    this.persist();
    this.emitChange();
  }

  /**
   * Advance the simulation clock by realDtSec using 120Hz fixed substeps (maxSubSteps = 8).
   */
  update(realDtSec: number): SimSnapshot {
    const safeDt = Number.isFinite(realDtSec) && realDtSec > 0 ? realDtSec : C.FIXED_DT;
    const instFps = 1 / Math.max(0.001, safeDt);
    this.fps = this.fps * 0.9 + instFps * 0.1;

    const clampedDt = Math.min(safeDt, 0.1) * this.overrides.timeScale;
    this.frameEvents = [];

    if (this.phase === 'launchpad' && this.isQuickPumping) {
      const target = this.saveData.lastLaunchParams.targetPressureBar;
      const { bottle } = resolveLoadout(this.saveData.equipped);
      this.pumpElapsed += clampedDt;
      const progress = clamp(this.pumpElapsed / C.QUICK_PUMP_DURATION, 0, 1);
      this.currentPressureBar =
        this.pumpStartPressureBar + (target - this.pumpStartPressureBar) * progress;

      if (this.currentPressureBar > bottle.pSafeBar && !this.warnedRedZone) {
        this.warnedRedZone = true;
        const over = clamp(
          (this.currentPressureBar - bottle.pSafeBar) /
            Math.max(1e-6, bottle.pBurstBar - bottle.pSafeBar),
          0,
          1
        );
        this.frameEvents.push({
          type: 'pressurize_warning',
          time: this.pumpElapsed,
          pressureBar: this.currentPressureBar,
          overRatio: over,
        });
      }

      if (progress >= 1) {
        this.currentPressureBar = target;
        this.beginFlight();
      } else {
        this.emitChange();
      }
      return this.getSnapshot();
    }

    if (this.phase === 'flight' && this.flight) {
      if (this.waitingBurstResult) {
        this.burstDelayTimer += clampedDt;
        if (this.burstDelayTimer >= BURST_PRESENTATION_DELAY) {
          this.waitingBurstResult = false;
          this.finalizeFlight('burst');
        } else {
          this.cachedSnapshot = null;
        }
        return this.getSnapshot();
      }

      this.accumulator += clampedDt;
      let subSteps = 0;
      const collected: GameEvent[] = [];

      while (
        this.accumulator >= C.FIXED_DT &&
        subSteps < C.MAX_SUB_STEPS &&
        !this.flight.settled
      ) {
        const deployNow = this.pendingStage2Press;
        this.pendingStage2Press = false;

        const stepEv = stepPhysics(
          this.flight,
          { pitchInput: this.pitchInput, deployStage2: deployNow },
          C.FIXED_DT
        );
        if (stepEv.length > 0) {
          collected.push(...stepEv);
          this.runEvents.push(...stepEv);
        }

        this.trailSampleTick += 1;
        if (this.trailSampleTick % 4 === 0 || this.flight.settled) {
          if (this.currentTrail.length < 400) {
            this.currentTrail.push({
              x: this.flight.x,
              y: this.flight.y,
              theta: this.flight.theta,
              t: this.flight.t,
            });
          }
        }

        this.accumulator -= C.FIXED_DT;
        subSteps += 1;
      }

      // Drop leftover excess accumulator if spiral of death occurs
      if (this.accumulator > C.FIXED_DT * C.MAX_SUB_STEPS) {
        this.accumulator = 0;
      }

      this.frameEvents = collected;
      this.cachedSnapshot = null;

      if (this.flight.settled) {
        this.finalizeFlight();
      } else if (subSteps > 0) {
        this.emitChange();
      }
    }

    return this.getSnapshot();
  }

  // --- Read-only Snapshots & QA Bridge ---

  getEconomy(): EconomyState {
    const inCalmPeriod = this.saveData.launchCount < C.FREE_CALM_FLIGHTS;
    const weatherWindowIndex = inCalmPeriod
      ? 0
      : Math.max(1, this.saveData.weatherWindowIndex);
    const weatherWindowRemaining = inCalmPeriod
      ? C.FREE_CALM_FLIGHTS - this.saveData.launchCount
      : Math.max(
          1,
          C.WEATHER_WINDOW_FLIGHTS - this.saveData.weatherValidFlightsInWindow
        );

    return {
      money: this.saveData.money,
      bestDistance: this.saveData.bestDistance,
      unlockedIds: [...this.saveData.unlockedIds],
      equipped: { ...this.saveData.equipped },
      reachedMilestones: [...this.saveData.reachedMilestones],
      launchCount: this.saveData.launchCount,
      validFlightCount: this.saveData.validFlightCount,
      windIntroduced: this.saveData.windIntroduced,
      lastResult: this.lastResult,
      weatherWindowIndex,
      weatherWindowRemaining,
    };
  }

  getSnapshot(): SimSnapshot {
    if (this.cachedSnapshot) return this.cachedSnapshot;

    const loadout = { ...this.saveData.equipped };
    const resolvedLoadout = resolveLoadout(loadout);
    const launchParams = { ...this.saveData.lastLaunchParams };
    const previewFill = this.phase === 'workshop' ? 0 : launchParams.fillRatio;
    const evaluation = evaluateLoadout(loadout, previewFill);

    let hoverPreviewPart: AnyPart | null = null;
    let hoverEvaluation: LoadoutEvaluation | null = null;
    if (this.phase === 'workshop' && this.hoverPartId) {
      const part = PARTS_BY_ID[this.hoverPartId] ?? null;
      if (part && loadout[part.slot] !== part.id) {
        hoverPreviewPart = part;
        hoverEvaluation = evaluateLoadout(
          { ...loadout, [part.slot]: part.id },
          0
        );
      }
    }

    const f = this.flight;
    const activeWeather = f ? f.weather : this.getActiveWeather();
    const windSpeed = f ? f.windSpeed : activeWeather.windGroundMs;
    const vBottle = resolvedLoadout.bottle.volumeL * 0.001;
    const maxWater = vBottle * C.RHO_WATER;

    const sm = f ? f.sm : evaluation.sm;
    const sCoM = f ? f.sCoM : evaluation.sCoM;
    const sCoP = f ? f.sCoP : evaluation.sCoP;
    const q = f ? f.q : 0;
    const speed = f ? Math.hypot(f.vx, f.vy) : 0;

    const snap: SimSnapshot = {
      phase: this.phase,
      flightStage: f ? f.stage : 'idle',
      loadout,
      resolvedLoadout,
      evaluation,
      launchParams,
      currentPressureBar: this.currentPressureBar,
      isQuickPumping: this.isQuickPumping,
      pumpProgress: this.isQuickPumping
        ? clamp(this.pumpElapsed / C.QUICK_PUMP_DURATION, 0, 1)
        : 0,

      t: f ? f.t : 0,
      x: f ? f.x : 0,
      y: f ? f.y : 0,
      vx: f ? f.vx : 0,
      vy: f ? f.vy : 0,
      speed,
      theta: f ? f.theta : (launchParams.angleDeg * Math.PI) / 180,
      omega: f ? f.omega : 0,
      alpha: f ? f.alpha : 0,
      q,
      qLat: f ? f.qLat : 0,
      waterMass: f ? f.waterMass : evaluation.waterMass,
      waterRatio:
        f && maxWater > 0 ? f.waterMass / maxWater : launchParams.fillRatio,
      pressurePa: f
        ? f.pressurePa
        : this.currentPressureBar * C.BAR_TO_PA + C.P_ATM,
      sCoM,
      sCoP,
      sm,
      stability: classifyStability(sm),
      windSpeed,
      windNoticePending: this.windNoticePending,

      finBroken: f ? f.finBroken : false,
      isSplit: f ? f.isSplit : false,
      stageDeployed: f ? f.stageDeployed : false,
      stageDeployPerfect: f ? f.stageDeployPerfect : false,
      canDeployStage2: f ? canDeployStage2Now(f) : false,
      stalling: f ? f.stalling : false,
      noseCrumpled: f ? f.noseCrumpled : false,
      burstOccurred: f ? f.burstOccurred : false,
      buried: f ? f.buried : false,
      onGround: f ? f.onGround : true,
      bounceCount: f ? f.bounceCount : 0,
      totalRollDeg: f ? f.totalRollRad * RAD2DEG : 0,
      peakAltitude: f ? f.peakAltitude : 0,
      peakSpeed: f ? f.peakSpeed : 0,
      peakQ: f ? f.peakQ : 0,
      maxDistance: f ? f.maxDistance : 0,
      pitchInput: this.pitchInput,
      lowAirspeedControl:
        Boolean(f) &&
        resolvedLoadout.avionics.hasPitchControl &&
        resolvedLoadout.avionics.ctrlTorqueBase === 0 &&
        q < C.LOW_AIRSPEED_Q_THRESHOLD,
      airTailDone: f ? f.airTailDone : false,
      groundTime:
        f && f.firstGroundTime >= 0 ? Math.max(0, f.t - f.firstGroundTime) : 0,

      ghostTrail: this.saveData.ghostTrail,
      currentTrail: this.currentTrail,
      events: this.runEvents,
      frameEvents: this.frameEvents,
      fps: Math.round(this.fps),
      nanDetected: f ? f.nanDetected : false,
      economy: this.getEconomy(),
      lastResult: this.lastResult,
      hoverPreviewPart,
      hoverEvaluation,
      activeSlot: this.activeSlot,

      weather: activeWeather,
      nextWeatherHint: this.getNextWeatherHint(),
      wetness: f ? f.wetness : 0,
      localWindX: f ? f.windSample.wx : activeWeather.windGroundMs,
      localWindY: f ? f.windSample.wy : 0,
      inThermal: f ? f.inThermal : false,
    };

    this.cachedSnapshot = snap;
    return snap;
  }

  setOverrides(overrides: QAOverrides): void {
    if (overrides.seed !== undefined && Number.isFinite(overrides.seed)) {
      this.overrides.seed = Math.floor(overrides.seed);
    }
    if (overrides.windSpeed !== undefined) {
      this.overrides.windSpeed = overrides.windSpeed;
    }
    if (overrides.burstRoll !== undefined) {
      this.overrides.burstRoll = overrides.burstRoll;
    }
    if (overrides.splitRoll !== undefined) {
      this.overrides.splitRoll = overrides.splitRoll;
    }
    if (overrides.splitTimeRoll !== undefined) {
      this.overrides.splitTimeRoll = overrides.splitTimeRoll;
    }
    if (overrides.weatherPreset !== undefined) {
      this.overrides.weatherPreset = overrides.weatherPreset;
    }
    if (overrides.weatherOverride !== undefined) {
      this.overrides.weatherOverride = overrides.weatherOverride;
    }
    if (
      overrides.timeScale !== undefined &&
      Number.isFinite(overrides.timeScale) &&
      overrides.timeScale > 0
    ) {
      this.overrides.timeScale = clamp(overrides.timeScale, 0.1, 20);
    }
    this.emitChange();
  }

  createQAHandle(): BottleRocketQA {
    return {
      getSnapshot: () => this.getSnapshot(),
      getEconomy: () => this.getEconomy(),
      setOverrides: (o: QAOverrides) => this.setOverrides(o),
      runHeadless: (loadout, launchParams, options) =>
        runHeadlessFlight(loadout, launchParams, options),
    };
  }
}
