import gameplay from '../catalog/gameplay.json';
import { computeExperimentSignature } from '../notebook';
import { MILESTONES, PHYSICS_CONSTANTS, resolveLoadout } from '../catalog';
import type {
  AirFieldSample,
  BakedRocketSpec,
  DiyConfig,
  FlightInput,
  FlightStage,
  GameEvent,
  HeadlessRunOptions,
  HeadlessRunResult,
  LaunchParams,
  Loadout,
  MassAeroScratch,
  ResolvedLoadout,
  TrajectoryPoint,
  WeatherKind,
  WeatherProfile,
} from '../types/contracts';
import {
  createAirFieldSample,
  createStandardCalmWeather,
  generateWeatherProfile,
  sampleAirField,
} from '../weather';
import { buildHeadlessRunResult } from './headlessResult';
import { diagnoseFlight } from './diagnose';
import {
  computeMassAeroMetricsInto,
  createDefaultBakedSpec,
  createMassAeroScratch,
} from './loadout';
import { RNG_DOMAIN_FLIGHT, createRng, deriveStreamSeed } from './rng';

const C = PHYSICS_CONSTANTS;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EMPTY_EVENTS: readonly GameEvent[] = Object.freeze([]);

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function wrapPi(angle: number): number {
  let a = (angle + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

export function computeStallFactor(alphaRad: number): number {
  const absDeg = Math.abs(alphaRad) * RAD2DEG;
  if (absDeg <= C.STALL_START_DEG) return 1.0;
  if (absDeg >= C.STALL_FULL_DEG) return C.STALL_MIN_FACTOR;
  const frac = (absDeg - C.STALL_START_DEG) / (C.STALL_FULL_DEG - C.STALL_START_DEG);
  return 1.0 - frac * (1.0 - C.STALL_MIN_FACTOR);
}

export interface FlightInitOptions {
  windSpeed?: number;
  seed?: number;
  burstRoll?: number | null;
  splitRoll?: number | null;
  splitTimeRoll?: number | null;
  prevBestDistance?: number;
  reachedMilestones?: readonly string[];
  weather?: WeatherProfile | Partial<WeatherProfile>;
  weatherPreset?: WeatherKind;
  diy?: Partial<DiyConfig>;
  bakedSpec?: BakedRocketSpec;
}

export interface FlightState {
  readonly loadout: Loadout;
  readonly resolved: ResolvedLoadout;
  readonly baked: BakedRocketSpec;
  readonly weather: WeatherProfile;
  readonly launchParams: LaunchParams;
  readonly windSpeed: number; // ground reference wind for M1 compatibility
  readonly vBottle: number;
  readonly vAir0: number;
  readonly pTargetPa: number;
  readonly nozzleArea: number;
  readonly prevBestDistance: number;
  readonly maxFlightTime: number;

  // Pre-allocated Zero-GC scratch buffers for 120Hz substep hot path
  readonly aeroScratch: MassAeroScratch;
  readonly windSample: AirFieldSample;

  // Launch rail geometry
  readonly launchCos: number;
  readonly launchSin: number;
  railTravelM: number;
  offRail: boolean;
  offRailTime: number;

  stage: FlightStage;
  t: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  theta: number;
  omega: number;
  alpha: number;
  q: number;
  qLat: number;

  waterMass: number;
  pressurePa: number;
  dPEndPa: number;
  airTailElapsed: number;
  airTailDone: boolean;
  xAtAirTailEnd: number;

  sCoM: number;
  sCoP: number;
  sm: number;
  smInitial: number;
  smDry: number;

  // Weather interaction state
  wetness: number;
  maxWetness: number;
  paperWetWarned: boolean;
  inThermal: boolean;
  thermalEnterY: number;
  thermalPeakY: number;
  thermalGainM: number;

  // Failure & control flags
  burstOccurred: boolean;
  willSplit: boolean;
  splitTime: number;
  splitDir: number;
  isSplit: boolean;
  finBroken: boolean;
  finSnapDir: number;
  stageDeployed: boolean;
  stageDeployPerfect: boolean;
  stalling: boolean;
  noseCrumpled: boolean;
  buried: boolean;
  onGround: boolean;
  bounceCount: number;
  firstGroundTime: number;
  lowSpeedTimer: number;
  settled: boolean;

  // Telemetry accumulators
  thetaUnwrapped: number;
  minThetaUnwrapped: number;
  maxThetaUnwrapped: number;
  totalRollRad: number;
  peakAltitude: number;
  peakSpeed: number;
  peakQ: number;
  maxDistance: number;
  maxEarlyAlphaDeg: number;
  minX: number;
  minY: number;
  nanDetected: boolean;
  crossedBestRecord: boolean;
  passedMilestoneIds: Set<string>;
  events: GameEvent[];
}

export function sanitizeLaunchParams(
  loadout: Loadout,
  params: LaunchParams,
  maxPressureBar?: number
): LaunchParams {
  const { bottle } = resolveLoadout(loadout);
  const pCap =
    maxPressureBar !== undefined && Number.isFinite(maxPressureBar)
      ? Math.max(C.MIN_PRESSURE_BAR, maxPressureBar)
      : bottle.pBurstBar;
  return {
    angleDeg: clamp(params.angleDeg, C.MIN_ANGLE_DEG, C.MAX_ANGLE_DEG),
    fillRatio: clamp(params.fillRatio, C.MIN_FILL_RATIO, C.MAX_FILL_RATIO),
    targetPressureBar: clamp(
      params.targetPressureBar,
      C.MIN_PRESSURE_BAR,
      pCap
    ),
  };
}

function isFullWeatherProfile(
  w: WeatherProfile | Partial<WeatherProfile>
): w is WeatherProfile {
  return (
    typeof w.windowIndex === 'number' &&
    typeof w.kind === 'string' &&
    typeof w.rhoAir === 'number' &&
    typeof w.pAmbPa === 'number' &&
    Array.isArray(w.thermals)
  );
}

function resolveFlightWeather(options: FlightInitOptions, seed: number): WeatherProfile {
  const hasWind =
    options.windSpeed !== undefined && Number.isFinite(options.windSpeed);

  if (options.weather && isFullWeatherProfile(options.weather)) {
    if (
      hasWind &&
      options.windSpeed !== options.weather.windGroundMs &&
      options.weather.kind === 'standard_calm'
    ) {
      return generateWeatherProfile(seed, options.weather.windowIndex, 100, {
        ...options.weather,
        windGroundMs: options.windSpeed,
        windUpperMs: options.windSpeed,
        gustAmpMs: 0,
      });
    }
    return options.weather;
  }

  if (options.weather || options.weatherPreset) {
    const partial = options.weather ?? {};
    const windPatch =
      hasWind &&
      partial.windGroundMs === undefined &&
      partial.windUpperMs === undefined
        ? {
            windGroundMs: options.windSpeed,
            windUpperMs: options.windSpeed,
            gustAmpMs: partial.gustAmpMs ?? 0,
          }
        : {};
    const winIdx =
      partial.windowIndex ?? (options.weatherPreset && options.weatherPreset !== 'standard_calm' ? 1 : 0);
    return generateWeatherProfile(seed, winIdx, 100, {
      preset: options.weatherPreset,
      ...windPatch,
      ...partial,
    });
  }

  // Legacy M1 path: uniform constant horizontal windSpeed on standard_calm atmosphere
  if (hasWind && options.windSpeed !== 0) {
    return generateWeatherProfile(seed, 0, 0, {
      kind: 'standard_calm',
      windGroundMs: options.windSpeed,
      windUpperMs: options.windSpeed,
      gustAmpMs: 0,
    });
  }

  return createStandardCalmWeather(0);
}

/**
 * Initialize a pure deterministic flight state.
 * Performs Stage 0 burst evaluation right at ignition.
 */
export function initFlight(
  loadout: Loadout,
  rawParams: LaunchParams,
  options: FlightInitOptions = {}
): { state: FlightState; events: GameEvent[] } {
  const resolved = resolveLoadout(loadout);
  const seed = options.seed ?? 12345;
  const weather = resolveFlightWeather(options, seed);
  const baked =
    options.bakedSpec ??
    createDefaultBakedSpec(loadout, resolved, weather, options.diy);
  const params = sanitizeLaunchParams(loadout, rawParams, baked.pBurstEffBar);

  // Isolated flight RNG stream
  const flightSeed = deriveStreamSeed(gameplay.dynamicEnvironment ? seed : gameplay.repeatableFlightSeed, RNG_DOMAIN_FLIGHT, 0);
  const rng = createRng(flightSeed);
  const burstRoll =
    options.burstRoll !== undefined && options.burstRoll !== null
      ? options.burstRoll
      : rng.next();
  const splitRoll =
    options.splitRoll !== undefined && options.splitRoll !== null
      ? options.splitRoll
      : rng.next();
  const splitTimeRoll =
    options.splitTimeRoll !== undefined && options.splitTimeRoll !== null
      ? options.splitTimeRoll
      : rng.next();
  const finSnapDir = rng.next() < 0.5 ? -1 : 1;
  const splitDir = rng.next() < 0.5 ? -1 : 1;

  const vBottle = baked.volumeM3;
  const rhoProp = baked.propellantDensityKgM3;
  const initialWaterMass = vBottle * params.fillRatio * rhoProp;
  const vAir0 = Math.max(0.05 * vBottle, vBottle - initialWaterMass / rhoProp);

  const effectiveTargetPressureBar =
    params.targetPressureBar + baked.chemPressureBar;
  const pTargetPa = effectiveTargetPressureBar * C.BAR_TO_PA;
  const nozzleArea = baked.nozzleAreaM2;
  const theta0 = params.angleDeg * DEG2RAD;

  // Initial wetness on launchpad (drizzle affects paper/balsa parts)
  const initialWetness = baked.hasWettablePart
    ? clamp(weather.padWetnessInit * baked.waterproofFactor, 0, 1)
    : 0;

  const aeroScratch = createMassAeroScratch();
  const windSample = createAirFieldSample();
  sampleAirField(weather, 0, 0, 0, windSample);

  computeMassAeroMetricsInto(
    baked,
    initialWaterMass,
    initialWetness,
    false,
    false,
    false,
    aeroScratch
  );
  const smInitial = aeroScratch.sm;
  const sCoMInitial = aeroScratch.sCoM;
  const sCoPInitial = aeroScratch.sCoP;
  const initialQBreakEff = aeroScratch.qBreakEff;

  const dryScratch = createMassAeroScratch();
  computeMassAeroMetricsInto(baked, 0, initialWetness, false, false, false, dryScratch);
  const smDry = dryScratch.sm;

  const passedMilestoneIds = new Set<string>(options.reachedMilestones ?? []);

  // Overpressure calculation (Stage 0) using weather & tape effective limits
  const over =
    effectiveTargetPressureBar > baked.pSafeEffBar
      ? clamp(
          (effectiveTargetPressureBar - baked.pSafeEffBar) /
            Math.max(1e-6, baked.pBurstEffBar - baked.pSafeEffBar),
          0,
          1
        )
      : 0;
  const burstProb = over * over;
  const burstOccurred =
    effectiveTargetPressureBar >= baked.pBurstEffBar - 1e-9 ||
    (over > 0 && burstRoll < burstProb);

  // Double-bottle split determination (only if survived burst & over > 0)
  let willSplit = false;
  let splitTime = 0.08;
  if (!burstOccurred && baked.canSplit && over > 0) {
    const splitProb = clamp(Math.pow(over, 1.5) * 0.85 * baked.splitProbMult, 0, 0.9);
    if (splitRoll < splitProb) {
      willSplit = true;
      splitTime = 0.02 + clamp(splitTimeRoll, 0, 1) * 0.12;
    }
  }

  const maxFlightTime =
    weather.thermals.length > 0
      ? C.THERMAL_HARD_MAX_FLIGHT_TIME
      : C.HARD_MAX_FLIGHT_TIME;

  // Launch rail only engages when extended above baseline 0.15m stub (or standard rail <=0.15m leaves near-instantly)
  const useExtendedRail = baked.launchRailLengthM > 0.151;
  const initEvents: GameEvent[] = [];

  const state: FlightState = {
    loadout: { ...loadout },
    resolved,
    baked,
    weather,
    launchParams: params,
    windSpeed: weather.windGroundMs,
    vBottle,
    vAir0,
    pTargetPa,
    nozzleArea,
    prevBestDistance: options.prevBestDistance ?? 0,
    maxFlightTime,

    aeroScratch,
    windSample,

    launchCos: Math.cos(theta0),
    launchSin: Math.sin(theta0),
    railTravelM: 0,
    offRail: burstOccurred || !useExtendedRail,
    offRailTime: burstOccurred || !useExtendedRail ? 0 : -1,

    stage: burstOccurred
      ? 'burst'
      : initialWaterMass > 1e-9
        ? 'water_thrust'
        : 'air_tail',
    t: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    theta: theta0,
    omega: 0,
    alpha: 0,
    q: 0,
    qLat: 0,

    waterMass: burstOccurred ? 0 : initialWaterMass,
    pressurePa: pTargetPa + weather.pAmbPa,
    dPEndPa: 0,
    airTailElapsed: 0,
    airTailDone: burstOccurred,
    xAtAirTailEnd: 0,

    sCoM: sCoMInitial,
    sCoP: sCoPInitial,
    sm: smInitial,
    smInitial,
    smDry,

    wetness: initialWetness,
    maxWetness: initialWetness,
    paperWetWarned: false,
    inThermal: false,
    thermalEnterY: 0,
    thermalPeakY: 0,
    thermalGainM: 0,

    burstOccurred,
    willSplit,
    splitTime,
    splitDir,
    isSplit: false,
    finBroken: false,
    finSnapDir,
    stageDeployed: false,
    stageDeployPerfect: false,
    stalling: false,
    noseCrumpled: false,
    buried: false,
    onGround: burstOccurred,
    bounceCount: 0,
    firstGroundTime: burstOccurred ? 0 : -1,
    lowSpeedTimer: 0,
    settled: burstOccurred,

    thetaUnwrapped: theta0,
    minThetaUnwrapped: theta0,
    maxThetaUnwrapped: theta0,
    totalRollRad: 0,
    peakAltitude: 0,
    peakSpeed: 0,
    peakQ: 0,
    maxDistance: 0,
    maxEarlyAlphaDeg: 0,
    minX: 0,
    minY: 0,
    nanDetected: false,
    crossedBestRecord: false,
    passedMilestoneIds,
    events: [],
  };

  if (baked.chemPressureBar > 0) {
    initEvents.push({
      type: 'chem_foam_surge',
      time: 0,
      pressureBar: effectiveTargetPressureBar,
    });
  }
  if (burstOccurred) {
    const noseSpeed = 5.5 + rng.next() * 3.5;
    const noseAngle = (35 + rng.next() * 30) * DEG2RAD;
    initEvents.push({
      type: 'burst',
      time: 0,
      x: 0,
      y: 0,
      pressureBar: effectiveTargetPressureBar,
      overRatio: over,
      noseLaunchVx: Math.cos(noseAngle) * noseSpeed,
      noseLaunchVy: Math.sin(noseAngle) * noseSpeed,
    });
    initEvents.push({
      type: 'settle',
      time: 0,
      xFinal: 0,
      reason: 'burst',
    });
  } else {
    initEvents.push({
      type: 'ignition',
      time: 0,
      x: 0,
      y: 0,
      pressureBar: effectiveTargetPressureBar,
      fillRatio: params.fillRatio,
      angleDeg: params.angleDeg,
    });
    if (
      baked.hasWettablePart &&
      initialWetness >= C.WET_WARNING_THRESHOLD
    ) {
      state.paperWetWarned = true;
      initEvents.push({
        type: 'paper_wet_warning',
        time: 0,
        wetness: initialWetness,
        qBreakEff: initialQBreakEff,
      });
    }
    // Dry launch (0% water) enters air tail immediately
    if (initialWaterMass <= 1e-9) {
      state.dPEndPa =
        Math.max(0, state.pressurePa - weather.pAmbPa) * (1 - baked.nozzleLeakLoss);
      initEvents.push({
        type: 'water_empty',
        time: 0,
        x: 0,
        y: 0,
        residualPressurePa: state.dPEndPa,
      });
    }
  }

  state.events.push(...initEvents);
  return { state, events: initEvents };
}

export function canDeployStage2Now(state: FlightState): boolean {
  return (
    !state.settled &&
    !state.burstOccurred &&
    !state.isSplit &&
    !state.onGround &&
    !state.finBroken &&
    !state.stageDeployed &&
    state.baked.hasStage2 &&
    state.airTailDone &&
    state.t >= C.STAGE2_MIN_TIME
  );
}

// Reuse the frozen empty batch. Allocate a stable batch only on eventful ticks.
function eventsSince(events: GameEvent[], start: number): readonly GameEvent[] {
  return events.length === start ? EMPTY_EVENTS : events.slice(start);
}

function finalizeThermalIfActive(state: FlightState): void {
  if (!state.inThermal) return;
  state.inThermal = false;
  const gain = Math.max(0, state.thermalPeakY - state.thermalEnterY);
  state.thermalGainM += gain;
  state.events.push({
    type: 'thermal_exit',
    time: state.t,
    x: state.x,
    y: state.y,
    totalGainM: gain,
  });
}

/**
 * Advance flight physics by one fixed substep dt (default 1/120 s).
 * Purely mutates the passed FlightState object using pre-allocated scratch buffers (Zero-GC hot path)
 * and returns events emitted in this step.
 */
export function stepPhysics(
  state: FlightState,
  input: FlightInput,
  dt: number = C.FIXED_DT
): readonly GameEvent[] {
  if (state.settled) return EMPTY_EVENTS;

  const eventStart = state.events.length;

  const baked = state.baked;
  const weather = state.weather;
  const pAmb = weather.pAmbPa;
  const rhoProp = baked.propellantDensityKgM3;
  const nextT = state.t + dt;

  // Dynamic hard flight ceiling safeguard (39.5s standard, 55.0s with thermals)
  if (nextT >= state.maxFlightTime) {
    state.t = state.maxFlightTime;
    finalizeThermalIfActive(state);
    state.y = Math.max(0, state.y);
    state.vx = 0;
    state.vy = 0;
    state.omega = 0;
    state.stage = 'settled';
    state.settled = true;
    state.events.push({
      type: 'settle',
      time: state.t,
      xFinal: state.x,
      reason: 'timeout',
    });
    return eventsSince(state.events, eventStart);
  }

  // Stage 2 deploy check (before aero computation so deployed wing takes effect immediately)
  if (input.deployStage2 && canDeployStage2Now(state)) {
    state.stageDeployed = true;
    state.stageDeployPerfect = Math.abs(state.vy) <= C.STAGE2_PERFECT_VY_MAX;
    state.events.push({
      type: 'stage_deploy',
      time: state.t,
      x: state.x,
      y: state.y,
      vy: state.vy,
      perfect: state.stageDeployPerfect,
    });
  }

  // Current mass, CoM, CoP, SM, Moment of Inertia (Zero-GC in-place)
  const metrics = computeMassAeroMetricsInto(
    baked,
    state.waterMass,
    state.wetness,
    state.finBroken,
    state.stageDeployed,
    state.stageDeployPerfect,
    state.aeroScratch
  );
  state.sCoM = metrics.sCoM;
  state.sCoP = metrics.sCoP;
  state.sm = metrics.sm;

  const totalMass = Math.max(1e-4, metrics.totalMass);
  const invMass = 1 / totalMass;

  // Ground sliding branch
  if (state.onGround) {
    state.t = nextT;
    state.y = 0;
    state.vy = 0;
    state.q = 0;
    state.qLat = 0;
    state.alpha = 0;
    finalizeThermalIfActive(state);

    // Ground friction (no wing lift on ground)
    const aFric = C.GROUND_FRICTION_G * C.G;
    if (Math.abs(state.vx) <= aFric * dt) {
      state.vx = 0;
    } else {
      state.vx -= Math.sign(state.vx) * aFric * dt;
    }

    state.x += state.vx * dt;
    if (state.x < C.X_MIN) {
      state.x = C.X_MIN;
      state.vx = 0;
    }

    // Gentle pitch rest if not buried
    if (!state.buried) {
      const targetTheta = Math.cos(state.theta) >= 0 ? 0 : Math.PI;
      const diff = wrapPi(targetTheta - state.theta);
      state.theta = wrapPi(state.theta + diff * Math.min(1, 10 * dt));
    }
    state.omega = 0;

    if (Math.abs(state.vx) < C.SETTLE_VX_THRESHOLD) {
      state.lowSpeedTimer += dt;
    } else {
      state.lowSpeedTimer = 0;
    }

    const groundElapsed =
      state.firstGroundTime >= 0 ? state.t - state.firstGroundTime : 0;

    if (
      state.lowSpeedTimer >= C.SETTLE_HOLD_TIME ||
      groundElapsed >= C.SETTLE_MAX_GROUND_TIME
    ) {
      state.stage = 'settled';
      state.settled = true;
      const reason =
        groundElapsed >= C.SETTLE_MAX_GROUND_TIME
          ? 'timeout'
          : state.buried
            ? 'buried'
            : 'stopped';
      state.events.push({
        type: 'settle',
        time: state.t,
        xFinal: state.x,
        reason,
      });
    }

    updateTelemetry(state);
    return eventsSince(state.events, eventStart);
  }

  // --- Airborne physics ---
  let fx = 0;
  let fy = -totalMass * C.G;

  const cosT = Math.cos(state.theta);
  const sinT = Math.sin(state.theta);

  // Stage 1A: Water thrust + double-bottle split check
  if (state.stage === 'water_thrust') {
    if (state.willSplit && !state.isSplit && state.t >= state.splitTime) {
      state.isSplit = true;
      state.waterMass = 0;
      state.airTailDone = true;
      state.offRail = true;
      state.stage = 'coasting';
      state.omega = clamp(
        state.omega + state.splitDir * 18.0,
        -C.OMEGA_MAX,
        C.OMEGA_MAX
      );
      state.events.push({
        type: 'bottle_split',
        time: state.t,
        x: state.x,
        y: state.y,
        vx: state.vx,
        vy: state.vy,
        theta: state.theta,
        omega: state.omega,
      });
    } else if (state.waterMass > 1e-9) {
      const vAir = Math.max(
        0.05 * state.vBottle,
        state.vBottle - state.waterMass / rhoProp
      );
      const pAbs =
        (state.pTargetPa + pAmb) * Math.pow(state.vAir0 / vAir, C.GAMMA);
      state.pressurePa = pAbs;
      const dP = Math.max(0, pAbs - pAmb) * (1 - baked.nozzleLeakLoss);
      const vExit = baked.nozzleCdEff * Math.sqrt((2 * dP) / rhoProp);
      const dmRate = rhoProp * state.nozzleArea * vExit;
      const dmStep = Math.min(state.waterMass, dmRate * dt);
      const dtEff = dmRate > 1e-12 ? dmStep / dmRate : 0;

      if (dtEff > 0) {
        const fThrust = dmRate * vExit * baked.nozzleThrustBoost;
        const fThrustStep = fThrust * (dtEff / dt);
        fx += fThrustStep * cosT;
        fy += fThrustStep * sinT;
      }

      state.waterMass = Math.max(0, state.waterMass - dmStep);

      if (state.waterMass <= 1e-9 || dP <= 1) {
        state.waterMass = 0;
        const vAirEnd = state.vBottle;
        const pAbsEnd =
          (state.pTargetPa + pAmb) * Math.pow(state.vAir0 / vAirEnd, C.GAMMA);
        state.pressurePa = pAbsEnd;
        state.dPEndPa = Math.max(0, pAbsEnd - pAmb) * (1 - baked.nozzleLeakLoss);
        state.airTailElapsed = 0;
        state.stage = 'air_tail';
        state.events.push({
          type: 'water_empty',
          time: nextT,
          x: state.x,
          y: state.y,
          residualPressurePa: state.dPEndPa,
        });
      }
    }
  } else if (state.stage === 'air_tail') {
    // Stage 1B: Area-conserved exponentially decaying air tail thrust
    const tauTail = baked.airTailTauSec;
    const fTail =
      C.AIR_TAIL_COEFF *
      state.nozzleArea *
      state.dPEndPa *
      Math.exp(-state.airTailElapsed / tauTail);
    fx += fTail * cosT;
    fy += fTail * sinT;

    state.airTailElapsed += dt;
    state.pressurePa =
      pAmb + state.dPEndPa * Math.exp(-state.airTailElapsed / tauTail);

    if (state.airTailElapsed >= baked.airTailDurationSec) {
      state.airTailDone = true;
      state.xAtAirTailEnd = state.x;
      state.pressurePa = pAmb;
      state.stage = 'coasting';
      state.events.push({
        type: 'air_tail_end',
        time: nextT,
        x: state.x,
        y: state.y,
        speed: Math.hypot(state.vx, state.vy),
      });
    }
  }

  // Stage 2: Sample spatial-temporal air field (Zero-GC)
  const wind = sampleAirField(weather, state.x, state.y, state.t, state.windSample);

  const vRelX = state.vx - wind.wx;
  const vRelY = state.vy - wind.wy;
  const vRel = Math.hypot(vRelX, vRelY);
  const q = 0.5 * weather.rhoAir * vRel * vRel;
  state.q = q;

  // Rain wetting integration for paper / balsa parts
  // Edge sealing limits the fraction of paper exposed to water. Saturation
  // refers to that exposed fraction, consistent with the pad's initial wetness.
  const exposedFraction = baked.waterproofFactor;
  if (baked.hasWettablePart && weather.rainRatePerSec > 0 && state.wetness < exposedFraction) {
    const dWet =
      weather.rainRatePerSec *
      (1 + 0.035 * vRel) *
      (exposedFraction - state.wetness) *
      dt;
    state.wetness = clamp(state.wetness + dWet, 0, exposedFraction);
    if (state.wetness > state.maxWetness) {
      state.maxWetness = state.wetness;
    }
    // Refresh metrics in-place so qBreakEff & areaFinEff reflect updated wetness
    computeMassAeroMetricsInto(
      baked,
      state.waterMass,
      state.wetness,
      state.finBroken,
      state.stageDeployed,
      state.stageDeployPerfect,
      state.aeroScratch
    );
    state.sCoM = metrics.sCoM;
    state.sCoP = metrics.sCoP;
    state.sm = metrics.sm;

    if (!state.paperWetWarned && state.wetness >= C.WET_WARNING_THRESHOLD) {
      state.paperWetWarned = true;
      state.events.push({
        type: 'paper_wet_warning',
        time: state.t,
        wetness: state.wetness,
        qBreakEff: metrics.qBreakEff,
      });
    }
  }

  // Thermal column enter / exit telemetry
  if (wind.inThermal) {
    if (!state.inThermal) {
      state.inThermal = true;
      state.thermalEnterY = state.y;
      state.thermalPeakY = state.y;
      state.events.push({
        type: 'thermal_enter',
        time: state.t,
        x: state.x,
        y: state.y,
        updraftMs: wind.thermalUpdraftMs,
      });
    } else if (state.airTailDone && state.y > state.thermalPeakY) {
      state.thermalPeakY = state.y;
    }
  } else if (state.inThermal) {
    finalizeThermalIfActive(state);
  }

  let alpha = 0;
  let qLat = 0;
  let tauAero = 0;

  if (vRel > 1e-4) {
    const phi = Math.atan2(vRelY, vRelX);
    alpha = wrapPi(state.theta - phi);
    state.alpha = alpha;

    if (
      state.offRail &&
      state.offRailTime >= 0 &&
      state.t - state.offRailTime <= 0.35
    ) {
      const absAlphaDeg = Math.abs(alpha) * RAD2DEG;
      if (absAlphaDeg > state.maxEarlyAlphaDeg) {
        state.maxEarlyAlphaDeg = absAlphaDeg;
      }
    }

    const sinA = Math.sin(alpha);
    qLat = q * (0.25 + Math.abs(sinA));
    state.qLat = qLat;

    // Fin snap check (uses wetness-attenuated qBreakEff)
    if (
      !state.finBroken &&
      baked.areaFinBase > 0 &&
      Number.isFinite(metrics.qBreakEff) &&
      qLat > metrics.qBreakEff
    ) {
      state.finBroken = true;
      state.omega = clamp(
        state.omega + state.finSnapDir * C.FIN_SNAP_OMEGA_IMPULSE,
        -C.OMEGA_MAX,
        C.OMEGA_MAX
      );
      state.events.push({
        type: 'fin_snap',
        time: state.t,
        x: state.x,
        y: state.y,
        qLat,
        qBreak: metrics.qBreakEff,
        finId: state.resolved.fins.id,
      });
      // Recompute aero metrics in-place (Zero-GC)
      computeMassAeroMetricsInto(
        baked,
        state.waterMass,
        state.wetness,
        true,
        state.stageDeployed,
        state.stageDeployPerfect,
        state.aeroScratch
      );
      state.sCoM = metrics.sCoM;
      state.sCoP = metrics.sCoP;
      state.sm = metrics.sm;
    }

    // Parasitic drag (body + wing airfoil profile drag + wet roughness), reduced by active gyro trim
    const trimDragFactor =
      !state.isSplit && !state.finBroken && baked.activeTrimDragFactor > 0
        ? baked.activeTrimDragFactor
        : 1.0;
    const cdBaseEff = baked.cdBase * metrics.cdWetMult;
    const fDragPara =
      q *
      (metrics.areaRef * (cdBaseEff + C.C_D_ALPHA * sinA * sinA) +
        metrics.profileAreaWing * C.C_D_WING) *
      trimDragFactor;

    // Lift & induced drag (only when active wing area > 0)
    let fLift = 0;
    let fDragInd = 0;
    if (metrics.activeAreaWing > 0) {
      const alphaLift = wrapPi(alpha + baked.wingIncRad);
      const stallFactor = computeStallFactor(alphaLift);
      const isNowStalling =
        Math.abs(alphaLift) * RAD2DEG > C.STALL_START_DEG && q > 20;
      if (isNowStalling !== state.stalling) {
        state.stalling = isNowStalling;
        state.events.push({
          type: 'stall_state',
          time: state.t,
          stalling: isNowStalling,
          alphaDeg: alphaLift * RAD2DEG,
        });
      }

      const cl = C.C_L_SLOPE * Math.sin(2 * alphaLift) * 0.5 * stallFactor;
      // Gradually unload the wing before the thermal deadline. Keep drag,
      // gravity, impacts and ground friction active through the approach.
      const remaining = state.maxFlightTime - state.t;
      const liftScale = state.weather.thermals.length
        ? clamp((remaining - C.SETTLE_MAX_GROUND_TIME) /
            (C.THERMAL_LANDING_RESERVE - C.SETTLE_MAX_GROUND_TIME), 0, 1)
        : 1;
      fLift = q * metrics.activeAreaWing * cl * liftScale;
      fDragInd =
        (fLift * fLift) /
        Math.max(
          1e-4,
          q * metrics.activeAreaWing * Math.PI * metrics.activeArEff
        );
    } else if (state.stalling) {
      state.stalling = false;
      state.events.push({
        type: 'stall_state',
        time: state.t,
        stalling: false,
        alphaDeg: alpha * RAD2DEG,
      });
    }

    const totalDrag = fDragPara + fDragInd;
    const invV = 1 / vRel;
    const ux = vRelX * invV;
    const uy = vRelY * invV;

    // Drag opposes v_rel: (-ux, -uy)
    fx -= totalDrag * ux;
    fy -= totalDrag * uy;

    // Lift is perpendicular to v_rel (+90 deg): (-uy, ux)
    fx += fLift * -uy;
    fy += fLift * ux;

    // Aerodynamic restoring/destabilizing torque (around trim equilibrium angle)
    const alphaStab = wrapPi(alpha - baked.trimRad);
    tauAero =
      -q *
      metrics.areaRef *
      baked.lengthM *
      C.K_STAB *
      metrics.sm *
      Math.sin(alphaStab);
  } else {
    state.alpha = 0;
    state.qLat = 0;
  }

  // Launch rail constrained motion (when extended rail > 0.15m is active)
  if (!state.offRail) {
    const fAlong = fx * state.launchCos + fy * state.launchSin;
    const fNormal = Math.abs(-fx * state.launchSin + fy * state.launchCos);
    const fric = C.RAIL_MU_FRICTION * fNormal;
    let vAlong = state.vx * state.launchCos + state.vy * state.launchSin;
    const fNetAlong = fAlong > fric ? fAlong - fric : fAlong < -fric ? fAlong + fric : 0;

    vAlong += fNetAlong * invMass * dt;
    if (vAlong < 0 && state.railTravelM <= 0) {
      vAlong = 0;
    }

    state.vx = vAlong * state.launchCos;
    state.vy = vAlong * state.launchSin;
    state.railTravelM += vAlong * dt;
    if (state.railTravelM < 0) state.railTravelM = 0;
    state.x = state.railTravelM * state.launchCos;
    state.y = state.railTravelM * state.launchSin;
    state.omega = 0;
    state.t = nextT;

    if (
      state.railTravelM >= baked.launchRailLengthM ||
      (state.airTailDone && vAlong <= 0.1) ||
      state.t >= 1.5
    ) {
      state.offRail = true;
      state.offRailTime = state.t;
    }

    updateTelemetry(state);
    return eventsSince(state.events, eventStart);
  }

  // Control torque (zero if split)
  let tauCtrl = 0;
  let dampGyro = 0;
  if (baked.hasPitchControl && !state.isSplit) {
    const pitchIn = clamp(input.pitchInput, -1, 1);
    tauCtrl = pitchIn * (baked.ctrlTorqueBase + baked.ctrlTorqueQ * q);
    dampGyro = baked.gyroDamping;
  }

  // Angular integration with analytic exponential damping
  const inertia = metrics.momentOfInertia;
  const omegaRaw = state.omega + ((tauAero + tauCtrl) / inertia) * dt;
  const dampRate = C.K_DAMP + dampGyro + C.K_DAMP_V * vRel;
  const omegaNext = clamp(
    omegaRaw * Math.exp(-dampRate * dt),
    -C.OMEGA_MAX,
    C.OMEGA_MAX
  );

  const dTheta = omegaNext * dt;
  state.omega = omegaNext;
  state.theta = wrapPi(state.theta + dTheta);
  state.thetaUnwrapped += dTheta;
  if (state.thetaUnwrapped < state.minThetaUnwrapped) {
    state.minThetaUnwrapped = state.thetaUnwrapped;
  }
  if (state.thetaUnwrapped > state.maxThetaUnwrapped) {
    state.maxThetaUnwrapped = state.thetaUnwrapped;
  }
  state.totalRollRad = state.maxThetaUnwrapped - state.minThetaUnwrapped;

  // Linear semi-implicit Euler integration
  state.vx += fx * invMass * dt;
  state.vy += fy * invMass * dt;
  state.x += state.vx * dt;
  state.y += state.vy * dt;
  state.t = nextT;

  // Update peak altitude inside thermal after vertical integration
  if (state.inThermal && state.airTailDone && state.y > state.thermalPeakY) {
    state.thermalPeakY = state.y;
  }

  // Backstop hay bale at x_min = -15.0 m
  if (state.x < C.X_MIN) {
    state.x = C.X_MIN;
    if (state.vx < 0) state.vx = 0;
  }

  // Stage 3: Ground contact check
  if (state.y <= 0) {
    state.y = 0;
    finalizeThermalIfActive(state);
    if (state.vy < 0 && state.t > 0.02) {
      if (state.firstGroundTime < 0) {
        state.firstGroundTime = state.t;
      }

      const impactSpeed = Math.hypot(state.vx, state.vy);
      const impactAngleDeg =
        Math.atan2(-state.vy, Math.abs(state.vx)) * RAD2DEG;
      const noseDown = -Math.sin(state.theta);

      if (
        impactAngleDeg > C.BURY_IMPACT_ANGLE_DEG &&
        noseDown > C.BURY_NOSE_DOWN_MIN &&
        impactSpeed > C.BURY_SPEED_MIN
      ) {
        // Steep bury ("插葱")
        state.vx = 0;
        state.vy = 0;
        state.omega = 0;
        state.onGround = true;
        state.buried = true;
        state.stage = 'landing';
        if (baked.noseFragile && !state.noseCrumpled) {
          state.noseCrumpled = true;
          state.events.push({
            type: 'nose_crumple',
            time: state.t,
            x: state.x,
            impactSpeed,
            noseId: state.resolved.nose.id,
          });
        }
      } else {
        const vyNew = -state.vy * C.BOUNCE_VY_RESTITUTION;
        const vxNew = state.vx * C.BOUNCE_VX_RETENTION;
        const groundElapsed = state.t - state.firstGroundTime;

        if (
          state.bounceCount < C.MAX_BOUNCES &&
          vyNew >= C.BOUNCE_VY_MIN &&
          groundElapsed < C.SETTLE_MAX_GROUND_TIME
        ) {
          state.bounceCount += 1;
          state.vy = vyNew;
          state.vx = vxNew;
          state.omega *= 0.5;
          state.stage = 'landing';
          state.events.push({
            type: 'bounce',
            time: state.t,
            x: state.x,
            impactSpeed,
            impactAngleDeg,
            bounceCount: state.bounceCount,
          });
        } else {
          // Enter ground slide (anti-Zeno protection)
          state.onGround = true;
          state.vy = 0;
          state.vx = vxNew;
          state.omega = 0;
          state.stage = 'landing';
        }
      }
    } else if (
      state.t > 0.15 &&
      state.stage !== 'water_thrust' &&
      state.stage !== 'air_tail'
    ) {
      // Skimming ground at vy >= 0 with negligible velocity after thrust
      if (state.firstGroundTime < 0) state.firstGroundTime = state.t;
      if (state.vy <= 0.1) {
        state.onGround = true;
        state.vy = 0;
        state.stage = 'landing';
      }
    }
  }

  // Enforce 3.0s post-first-touchdown force settle even mid-bounce
  if (
    !state.settled &&
    state.firstGroundTime >= 0 &&
    state.t - state.firstGroundTime >= C.SETTLE_MAX_GROUND_TIME
  ) {
    state.y = 0;
    state.vx = 0;
    state.vy = 0;
    state.omega = 0;
    state.onGround = true;
    state.stage = 'settled';
    state.settled = true;
    state.events.push({
      type: 'settle',
      time: state.t,
      xFinal: state.x,
      reason: 'timeout',
    });
  }

  updateTelemetry(state);
  return eventsSince(state.events, eventStart);
}

function updateTelemetry(state: FlightState): void {
  if (
    !Number.isFinite(state.x) ||
    !Number.isFinite(state.y) ||
    !Number.isFinite(state.vx) ||
    !Number.isFinite(state.vy) ||
    !Number.isFinite(state.theta) ||
    !Number.isFinite(state.omega) ||
    !Number.isFinite(state.q)
  ) {
    state.nanDetected = true;
    state.x = Number.isFinite(state.x) ? state.x : 0;
    state.y = Number.isFinite(state.y) ? Math.max(0, state.y) : 0;
    state.vx = 0;
    state.vy = 0;
    state.omega = 0;
    state.settled = true;
    state.stage = 'settled';
    return;
  }

  const speed = Math.hypot(state.vx, state.vy);
  if (state.y > state.peakAltitude) state.peakAltitude = state.y;
  if (speed > state.peakSpeed) state.peakSpeed = speed;
  if (state.q > state.peakQ) state.peakQ = state.q;
  if (state.x > state.maxDistance) state.maxDistance = state.x;
  if (state.x < state.minX) state.minX = state.x;
  if (state.y < state.minY) state.minY = state.y;

  // Record-crossing live event
  if (
    state.prevBestDistance > 0 &&
    !state.crossedBestRecord &&
    state.x > state.prevBestDistance
  ) {
    state.crossedBestRecord = true;
    state.events.push({
      type: 'cross_best_record',
      time: state.t,
      x: state.x,
      prevBest: state.prevBestDistance,
    });
  }

  // Milestone live events
  for (let i = 0; i < MILESTONES.length; i++) {
    const m = MILESTONES[i];
    if (!state.passedMilestoneIds.has(m.id) && state.x >= m.distance) {
      state.passedMilestoneIds.add(m.id);
      state.events.push({
        type: 'milestone_passed',
        time: state.t,
        milestoneId: m.id,
        distance: m.distance,
        name: m.name,
      });
    }
  }
}

/**
 * Run a complete deterministic headless flight from launch to settlement.
 * Used by Vitest suites (U01-U14) and QA headless runner hooks.
 */
export function runHeadlessFlight(
  loadout: Loadout,
  launchParams: LaunchParams,
  options: HeadlessRunOptions = {}
): HeadlessRunResult {
  const { state } = initFlight(loadout, launchParams, {
    windSpeed: options.windSpeed,
    seed: options.seed ?? 12345,
    burstRoll: options.burstRoll,
    splitRoll: options.splitRoll,
    splitTimeRoll: options.splitTimeRoll,
    prevBestDistance: options.prevBestDistance ?? 0,
    reachedMilestones: options.reachedMilestones ?? [],
    weather: options.weather,
    weatherPreset: options.weatherPreset,
    diy: options.diy,
  });

  const defaultMaxTime = state.weather.thermals.length > 0 ? 60 : 45;
  const maxTime = options.maxSimTime ?? defaultMaxTime;
  const trail: TrajectoryPoint[] = [];
  let sampleCounter = 0;

  if (options.recordTrail) {
    trail.push({ x: state.x, y: state.y, theta: state.theta, t: state.t });
  }

  while (!state.settled && state.t < maxTime) {
    const input: FlightInput = options.controlScript
      ? options.controlScript({
          t: state.t,
          x: state.x,
          y: state.y,
          vx: state.vx,
          vy: state.vy,
          theta: state.theta,
          omega: state.omega,
          alpha: state.alpha,
          q: state.q,
          airTailDone: state.airTailDone,
          canDeployStage2: canDeployStage2Now(state),
          stageDeployed: state.stageDeployed,
          finBroken: state.finBroken,
          onGround: state.onGround,
        })
      : { pitchInput: 0, deployStage2: false };

    stepPhysics(state, input, C.FIXED_DT);

    if (options.recordTrail) {
      sampleCounter += 1;
      if (sampleCounter % 6 === 0 || state.settled) {
        trail.push({ x: state.x, y: state.y, theta: state.theta, t: state.t });
      }
    }
  }

  const totalRollDeg = state.totalRollRad * RAD2DEG;
  const groundTime =
    state.firstGroundTime >= 0 ? Math.max(0, state.t - state.firstGroundTime) : 0;
  const coastingGainM =
    state.airTailDone && !state.burstOccurred && !state.isSplit
      ? Math.max(0, state.x - state.xAtAirTailEnd)
      : 0;

  const digest = diagnoseFlight({
    prevBestDistance: state.prevBestDistance,
    experimentSignature: computeExperimentSignature(
      state.loadout, state.baked.diy, state.launchParams, state.weather.windowIndex
    ),
    xFinal: state.x,
    peakAltitude: state.peakAltitude,
    peakSpeed: state.peakSpeed,
    peakQ: state.peakQ,
    flightTime: state.t,
    totalRollDeg,
    fillRatio: state.launchParams.fillRatio,
    burstOccurred: state.burstOccurred,
    isSplit: state.isSplit,
    finBroken: state.finBroken,
    maxWetness: state.maxWetness,
    thermalGainM: state.thermalGainM,
    coastingGainM,
  });

  const result = buildHeadlessRunResult(
    digest,
    options.prevBestDistance ?? 0,
    options.reachedMilestones ?? [],
    state.events
  );

  return {
    xFinal: result.xFinal,
    peakAltitude: state.peakAltitude,
    peakSpeed: state.peakSpeed,
    peakQ: state.peakQ,
    flightTime: state.t,
    totalRollDeg,
    smInitial: state.smInitial,
    smDry: state.smDry,
    finBroken: state.finBroken,
    isSplit: state.isSplit,
    burstOccurred: state.burstOccurred,
    stageDeployed: state.stageDeployed,
    stageDeployPerfect: state.stageDeployPerfect,
    noseCrumpled: state.noseCrumpled,
    bounceCount: state.bounceCount,
    groundTime,
    minX: state.minX,
    minY: state.minY,
    nanDetected: state.nanDetected,
    settled: state.settled,
    events: state.events,
    result,
    trail,
    maxWetness: state.maxWetness,
    thermalGainM: state.thermalGainM,
    coastingGainM,
    pSafeEffBar: state.baked.pSafeEffBar,
    weatherKind: state.weather.kind,
    maxEarlyAlphaDeg: state.maxEarlyAlphaDeg,
    digest,
  };
}
