import gameplay from '../catalog/gameplay.json';
import {
  DEFAULT_DIY_CONFIG,
  PARTS_BY_ID,
  PHYSICS_CONSTANTS,
  resolveLoadout,
} from '../catalog';
import {
  bakeRocketSpec,
  getDiyUnlockState,
  sanitizeDiyForPlayer,
} from '../diy';
import { refundPartTransaction, settleFlightEconomy } from '../economy';
import {
  classifyWaterBucket,
  compareWithPinned,
  computeExperimentSignature,
  createPinnedExperiment,
  mergeWaterBuckets,
} from '../notebook';
import {
  RNG_DOMAIN_FLIGHT,
  canDeployStage2Now,
  clamp,
  classifyStability,
  deriveStreamSeed,
  diagnoseFlight,
  evaluateLoadout,
  initFlight,
  runHeadlessFlight,
  sanitizeLaunchParams,
  stepPhysics,
} from '../physics';
import type { FlightState } from '../physics';
import { SaveStore, createDefaultSave } from '../storage';
import type { SaveData, StorageLike } from '../storage';
import type {
  AnyPart,
  BottleRocketQA,
  DiyConfig,
  EconomyState,
  GameActions,
  GameEvent,
  LaunchParams,
  Loadout,
  LoadoutEvaluation,
  NotebookEntry,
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

interface LastFlightPinSource {
  readonly id: string;
  readonly loadout: Readonly<Loadout>;
  readonly diy: Readonly<DiyConfig>;
  readonly launchParams: Readonly<LaunchParams>;
  readonly weatherKind: WeatherKind;
  readonly xFinal: number;
  readonly peakQ: number;
  readonly finBroken: boolean;
  readonly trail: readonly TrajectoryPoint[];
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
    diy: Partial<DiyConfig> | null;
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
  private previousTrail: readonly TrajectoryPoint[] = [];
  private currentTrail: TrajectoryPoint[] = [];
  private lastFlightPinSource: LastFlightPinSource | null = null;

  // Telemetry & events
  private lastResult: RunResult | null = null;
  private runEvents: GameEvent[] = [];
  private frameEvents: GameEvent[] = [];
  private fps = 60;
  private cachedSnapshot: SimSnapshot | null = null;

  constructor(options: GameControllerOptions = {}) {
    this.store = new SaveStore(options.storage);
    this.unlockAll = Boolean(options.unlockAll);
    const seed = options.seed ?? 12345;
    this.saveData = this.store.load(this.unlockAll, seed);

    this.overrides = {
      seed: options.seed ?? this.saveData.weatherSeed,
      windSpeed: options.windOverride ?? null,
      burstRoll: null,
      splitRoll: null,
      splitTimeRoll: null,
      timeScale: 1,
      weatherPreset: null,
      weatherOverride: null,
      diy: null,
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
        ...windPatch,
        ...(this.overrides.weatherOverride ?? {}),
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

  private getActiveDiy(): DiyConfig {
    const resolved = resolveLoadout(this.saveData.equipped);
    if (this.overrides.diy) {
      return {
        ...DEFAULT_DIY_CONFIG,
        ...this.saveData.diyConfig,
        ...this.overrides.diy,
      };
    }
    return sanitizeDiyForPlayer(
      this.saveData.diyConfig,
      this.saveData.bestDistance,
      this.unlockAll,
      resolved.nozzle
    );
  }

  private getCurrentPressureBounds(): { pSafeEff: number; pBurstEff: number; chemBar: number } {
    const resolved = resolveLoadout(this.saveData.equipped);
    const baked = bakeRocketSpec(
      resolved,
      this.getActiveDiy(),
      undefined,
      this.getActiveWeather(),
      { enforceUiBounds: this.overrides.diy === null }
    );
    return {
      pSafeEff: baked.pSafeEffBar,
      pBurstEff: baked.pBurstEffBar,
      chemBar: baked.chemPressureBar,
    };
  }

  private prepareLaunchpadWind(): void {
    if (
      gameplay.dynamicEnvironment && this.overrides.windSpeed === null &&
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

  refundPart(partId: string): boolean {
    const tx = refundPartTransaction(
      partId,
      this.saveData.unlockedIds,
      this.saveData.equipped,
      this.saveData.money
    );
    if (!tx.refunded) return false;

    const prevBottleId = this.saveData.equipped.bottle;
    this.saveData.money = tx.nextMoney;
    this.saveData.unlockedIds = [...tx.nextUnlockedIds];
    this.saveData.equipped = { ...tx.nextEquipped };

    const resolved = resolveLoadout(this.saveData.equipped);
    this.saveData.diyConfig = sanitizeDiyForPlayer(
      this.saveData.diyConfig,
      this.saveData.bestDistance,
      this.unlockAll,
      resolved.nozzle
    );
    const { pSafeEff, pBurstEff } = this.getCurrentPressureBounds();
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      {
        ...this.saveData.lastLaunchParams,
        targetPressureBar:
          this.saveData.equipped.bottle !== prevBottleId
            ? pSafeEff
            : this.saveData.lastLaunchParams.targetPressureBar,
      },
      pBurstEff
    );
    this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;
    this.persist();
    this.emitChange();
    return true;
  }

  setDiyConfig(patch: Partial<DiyConfig>): void {
    if (this.isQuickPumping) return;
    const resolved = resolveLoadout(this.saveData.equipped);
    this.saveData.diyConfig = sanitizeDiyForPlayer(
      { ...this.saveData.diyConfig, ...patch },
      this.saveData.bestDistance,
      this.unlockAll,
      resolved.nozzle
    );
    const { pBurstEff } = this.getCurrentPressureBounds();
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      this.saveData.lastLaunchParams,
      pBurstEff
    );
    this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;
    this.persist();
    this.emitChange();
  }

  pinLastFlight(): void {
    if (!this.lastFlightPinSource) return;
    this.saveData.pinnedExperiment = createPinnedExperiment(this.lastFlightPinSource);
    this.persist();
    this.emitChange();
  }

  clearPinnedFlight(): void {
    if (!this.saveData.pinnedExperiment) return;
    this.saveData.pinnedExperiment = null;
    this.persist();
    this.emitChange();
  }

  private applyEquip(part: AnyPart): void {
    const prevBottleId = this.saveData.equipped.bottle;
    this.saveData.equipped = {
      ...this.saveData.equipped,
      [part.slot]: part.id,
    };

    const resolved = resolveLoadout(this.saveData.equipped);
    this.saveData.diyConfig = sanitizeDiyForPlayer(
      this.saveData.diyConfig,
      this.saveData.bestDistance,
      this.unlockAll,
      resolved.nozzle
    );

    const { pSafeEff, pBurstEff } = this.getCurrentPressureBounds();
    if (part.slot === 'bottle' && part.id !== prevBottleId) {
      this.saveData.lastLaunchParams = sanitizeLaunchParams(
        this.saveData.equipped,
        {
          ...this.saveData.lastLaunchParams,
          targetPressureBar: pSafeEff,
        },
        pBurstEff
      );
    } else {
      this.saveData.lastLaunchParams = sanitizeLaunchParams(
        this.saveData.equipped,
        this.saveData.lastLaunchParams,
        pBurstEff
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
    this.prepareLaunchpadWind();
    const { pBurstEff } = this.getCurrentPressureBounds();
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      this.saveData.lastLaunchParams,
      pBurstEff
    );
    this.currentPressureBar = this.saveData.lastLaunchParams.targetPressureBar;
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
    const { pBurstEff } = this.getCurrentPressureBounds();
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      { ...this.saveData.lastLaunchParams, angleDeg },
      pBurstEff
    );
    this.persist();
    this.emitChange();
  }

  setFillRatio(fillRatio: number): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    const { pBurstEff } = this.getCurrentPressureBounds();
    this.saveData.lastLaunchParams = sanitizeLaunchParams(
      this.saveData.equipped,
      { ...this.saveData.lastLaunchParams, fillRatio },
      pBurstEff
    );
    this.persist();
    this.emitChange();
  }

  setTargetPressure(pressureBar: number): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    const { pSafeEff, pBurstEff, chemBar } = this.getCurrentPressureBounds();
    const prevEff = this.saveData.lastLaunchParams.targetPressureBar + chemBar;
    const sanitized = sanitizeLaunchParams(
      this.saveData.equipped,
      {
        ...this.saveData.lastLaunchParams,
        targetPressureBar: pressureBar,
      },
      pBurstEff
    );
    this.saveData.lastLaunchParams = sanitized;
    this.currentPressureBar = sanitized.targetPressureBar;

    const nextEff = sanitized.targetPressureBar + chemBar;
    const inRed = nextEff > pSafeEff;
    const events: GameEvent[] = [];
    if (inRed && prevEff <= pSafeEff) {
      const over = clamp(
        (nextEff - pSafeEff) / Math.max(1e-6, pBurstEff - pSafeEff),
        0,
        1
      );
      events.push({
        type: 'pressurize_warning',
        time: 0,
        pressureBar: nextEff,
        overRatio: over,
      });
    }
    this.frameEvents = events;
    this.persist();
    this.emitChange();
  }

  pumpOnce(): void {
    if (this.phase !== 'launchpad' || this.isQuickPumping) return;
    const { pSafeEff, pBurstEff, chemBar } = this.getCurrentPressureBounds();
    const stepBar = Math.max(0.25, (pBurstEff - 1.0) / 14);
    const nextPressure = clamp(
      Math.round((this.saveData.lastLaunchParams.targetPressureBar + stepBar) * 20) / 20,
      C.MIN_PRESSURE_BAR,
      pBurstEff
    );
    this.saveData.lastLaunchParams = {
      ...this.saveData.lastLaunchParams,
      targetPressureBar: nextPressure,
    };
    this.currentPressureBar = nextPressure;

    const effP = nextPressure + chemBar;
    const inRedZone = effP > pSafeEff;
    const events: GameEvent[] = [
      {
        type: 'pressurize_step',
        time: 0,
        pressureBar: effP,
        inRedZone,
      },
    ];
    if (inRedZone) {
      const over = clamp(
        (effP - pSafeEff) / Math.max(1e-6, pBurstEff - pSafeEff),
        0,
        1
      );
      events.push({
        type: 'pressurize_warning',
        time: 0,
        pressureBar: effP,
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
    this.saveData = createDefaultSave(this.unlockAll, this.overrides.seed);
    this.phase = 'workshop';
    this.activeSlot = 'bottle';
    this.hoverPartId = null;
    this.flight = null;
    this.lastResult = null;
    this.lastFlightPinSource = null;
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
    const diy = this.getActiveDiy();
    const resolved = resolveLoadout(this.saveData.equipped);
    const baked = bakeRocketSpec(resolved, diy, undefined, weather, {
      enforceUiBounds: this.overrides.diy === null,
    });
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
        diy,
        bakedSpec: baked,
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
    this.previousTrail = this.saveData.ghostTrail;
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
    if (this.phase !== 'flight' || !this.flight?.settled) return;
    const f = this.flight;
    // A watchdog abort is neither a win nor a loss. Never persist a partial run.
    if (f.nanDetected || !Number.isFinite(f.x) || f.t >= f.maxFlightTime) {
      this.goToLaunchpad();
      return;
    }

    const totalRollDeg = f.totalRollRad * RAD2DEG;
    const coastingGainM =
      f.airTailDone && !f.burstOccurred && !f.isSplit
        ? Math.max(0, f.x - f.xAtAirTailEnd)
        : 0;

    const signature = computeExperimentSignature(
      f.loadout,
      f.baked.diy,
      f.launchParams,
      f.weather.windowIndex
    );

    // 1. Pure physics diagnosis (ZERO money in src/physics/)
    const digest = diagnoseFlight({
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
      maxWetness: f.maxWetness,
      thermalGainM: f.thermalGainM,
      coastingGainM,
      prevBestDistance: f.prevBestDistance,
      experimentSignature: signature,
    });

    // 2. Notebook updates (water buckets & Pin single-variable comparison)
    const bucket = classifyWaterBucket(
      f.loadout.bottle,
      f.launchParams.fillRatio,
      f.burstOccurred
    );
    const nextWaterBuckets = mergeWaterBuckets(this.saveData.waterBuckets, bucket);

    const pinComparison = compareWithPinned(this.saveData.pinnedExperiment, {
      loadout: f.loadout,
      diy: f.baked.diy,
      launchParams: f.launchParams,
      xFinal: digest.xFinal,
      peakQ: digest.peakQ,
      finBroken: f.finBroken,
    });

    // 3. Research-grant economy settlement (strictly in src/economy/)
    const effectivePressureBar =
      f.launchParams.targetPressureBar + f.baked.chemPressureBar;

    const settled = settleFlightEconomy({
      digest,
      prevBestDistance: this.saveData.bestDistance,
      reachedMilestones: this.saveData.reachedMilestones,
      claimedDiscoveries: this.saveData.claimedDiscoveries,
      loadout: f.loadout,
      diy: f.baked.diy,
      launchParams: f.launchParams,
      weather: f.weather,
      waterBucketsAfterFlight: nextWaterBuckets,
      pinComparison,
      flightMeta: {
        smInitial: f.smInitial,
        smDry: f.smDry,
        pSafeEffBar: f.baked.pSafeEffBar,
        effectivePressureBar,
        burstOccurred: f.burstOccurred,
        isSplit: f.isSplit,
        finBroken: f.finBroken,
        bottleVolumeL: f.resolved.bottle.volumeL,
        hasWettablePart: f.baked.hasWettablePart,
        events: f.events,
      },
    });

    if (settled.discoveryEvents.length > 0) {
      this.runEvents.push(...settled.discoveryEvents);
      this.frameEvents = [...this.frameEvents, ...settled.discoveryEvents];
    }

    const result = settled.runResult;
    this.lastResult = result;
    this.saveData.money += result.rewardBreakdown.total;
    this.saveData.bestDistance = settled.nextBestDistance;
    this.saveData.reachedMilestones = [...settled.nextReachedMilestones];
    this.saveData.claimedDiscoveries = [...settled.nextClaimedDiscoveries];
    this.saveData.waterBuckets = nextWaterBuckets;

    this.saveData.launchCount += 1;

    // Record compact notebook entry
    const entry: NotebookEntry = {
      id: `run_${this.saveData.launchCount}_${signature}`,
      launchNo: this.saveData.launchCount,
      signature,
      weatherKind: f.weather.kind,
      propellantId: f.baked.diy.propellantId,
      xFinal: digest.xFinal,
      peakAltitude: digest.peakAltitude,
      peakQ: digest.peakQ,
      title: digest.title,
      isFailure: digest.isFailure,
    };
    this.saveData.recentNotebook = [entry, ...this.saveData.recentNotebook.filter(item => item.signature !== signature)].slice(0, 25);

    if (!f.burstOccurred) {
      this.saveData.validFlightCount += 1;
      if (this.currentTrail.length >= 2) {
        this.saveData.ghostTrail = [...this.currentTrail];
      }
      this.lastFlightPinSource = {
        id: entry.id,
        loadout: { ...f.loadout },
        diy: { ...f.baked.diy },
        launchParams: { ...f.launchParams },
        weatherKind: f.weather.kind,
        xFinal: digest.xFinal,
        peakQ: digest.peakQ,
        finBroken: f.finBroken,
        trail: [...this.currentTrail],
      };
    } else {
      this.lastFlightPinSource = null;
    }

    // Anti-SL weather window progression: advance every 3 valid experiments (GDD v1.5 §2.2)
    const validWeatherExp = isValidWeatherExperiment({
      burstOccurred: f.burstOccurred,
      fillRatio: f.launchParams.fillRatio,
      flightTime: f.t,
      xFinal: f.x,
    });
    if (
      gameplay.dynamicEnvironment && this.overrides.windSpeed === null &&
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
      const { pSafeEff, pBurstEff, chemBar } = this.getCurrentPressureBounds();
      this.pumpElapsed += clampedDt;
      const progress = clamp(this.pumpElapsed / C.QUICK_PUMP_DURATION, 0, 1);
      this.currentPressureBar =
        this.pumpStartPressureBar + (target - this.pumpStartPressureBar) * progress;

      const effP = this.currentPressureBar + chemBar;
      if (effP > pSafeEff && !this.warnedRedZone) {
        this.warnedRedZone = true;
        const over = clamp(
          (effP - pSafeEff) / Math.max(1e-6, pBurstEff - pSafeEff),
          0,
          1
        );
        this.frameEvents.push({
          type: 'pressurize_warning',
          time: this.pumpElapsed,
          pressureBar: effP,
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
    const inCalmPeriod = !gameplay.dynamicEnvironment || this.saveData.launchCount < C.FREE_CALM_FLIGHTS;
    const weatherWindowIndex = inCalmPeriod
      ? 0
      : Math.max(1, this.saveData.weatherWindowIndex);
    const weatherWindowRemaining = !gameplay.dynamicEnvironment ? 0 : inCalmPeriod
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
      windIntroduced: gameplay.dynamicEnvironment && this.saveData.windIntroduced,
      lastResult: this.lastResult,
      claimedDiscoveries: [...this.saveData.claimedDiscoveries],
      weatherWindowIndex,
      weatherWindowRemaining,
    };
  }

  getSnapshot(): SimSnapshot {
    if (this.cachedSnapshot) return this.cachedSnapshot;

    const loadout = { ...this.saveData.equipped };
    const resolvedLoadout = resolveLoadout(loadout);
    const launchParams = { ...this.saveData.lastLaunchParams };
    const f = this.flight;
    const activeWeather = f ? f.weather : this.getActiveWeather();
    const activeDiy = f ? f.baked.diy : this.getActiveDiy();
    const diyUnlocks = getDiyUnlockState(this.saveData.bestDistance, this.unlockAll);

    const previewFill = launchParams.fillRatio;
    const evaluation = evaluateLoadout(loadout, previewFill, activeWeather, activeDiy);

    let hoverPreviewPart: AnyPart | null = null;
    let hoverEvaluation: LoadoutEvaluation | null = null;
    if (this.phase === 'workshop' && this.hoverPartId) {
      const part = PARTS_BY_ID[this.hoverPartId] ?? null;
      if (part && loadout[part.slot] !== part.id) {
        hoverPreviewPart = part;
        hoverEvaluation = evaluateLoadout(
          { ...loadout, [part.slot]: part.id },
          previewFill,
          activeWeather,
          activeDiy
        );
      }
    }

    const windSpeed = f ? f.windSpeed : activeWeather.windGroundMs;
    const vBottle = resolvedLoadout.bottle.volumeL * 0.001;
    const rhoProp = f ? f.baked.propellantDensityKgM3 : C.RHO_WATER;
    const maxWater = vBottle * rhoProp;
    const chemBar = f
      ? f.baked.chemPressureBar
      : bakeRocketSpec(resolvedLoadout, activeDiy, undefined, activeWeather).chemPressureBar;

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
        : (this.currentPressureBar + chemBar) * C.BAR_TO_PA + activeWeather.pAmbPa,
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

      ghostTrail: this.phase === 'result' && this.previousTrail.length ? this.previousTrail : this.saveData.ghostTrail,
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

      diy: activeDiy,
      diyUnlocks,
      weather: activeWeather,
      nextWeatherHint: this.getNextWeatherHint(),
      wetness: f ? f.wetness : 0,
      localWindX: f ? f.windSample.wx : activeWeather.windGroundMs,
      localWindY: f ? f.windSample.wy : 0,
      inThermal: f ? f.inThermal : false,
      effectivePressureBar: this.currentPressureBar + chemBar,
      pinnedExperiment: this.saveData.pinnedExperiment,
      canPinLastFlight: Boolean(this.lastFlightPinSource),
      waterBuckets: this.saveData.waterBuckets,
      recentNotebook: this.saveData.recentNotebook,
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
    if (overrides.weather !== undefined) this.overrides.weatherOverride = overrides.weather;
    if (overrides.weatherOverride !== undefined) {
      this.overrides.weatherOverride = overrides.weatherOverride;
    }
    if (overrides.diy !== undefined) {
      this.overrides.diy = overrides.diy;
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
