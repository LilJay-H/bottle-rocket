import { MILESTONES, PHYSICS_CONSTANTS, resolveLoadout } from '../catalog';
import type {
  FlightInput,
  FlightStage,
  GameEvent,
  HeadlessRunOptions,
  HeadlessRunResult,
  LaunchParams,
  Loadout,
  ResolvedLoadout,
  TrajectoryPoint,
} from '../types/contracts';
import { buildRunResult } from './diagnose';
import { computeMassAeroMetrics } from './loadout';
import { createRng } from './rng';

const C = PHYSICS_CONSTANTS;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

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
  windSpeed: number;
  seed?: number;
  burstRoll?: number | null;
  splitRoll?: number | null;
  splitTimeRoll?: number | null;
  prevBestDistance?: number;
  reachedMilestones?: readonly string[];
}

export interface FlightState {
  readonly loadout: Loadout;
  readonly resolved: ResolvedLoadout;
  readonly launchParams: LaunchParams;
  readonly windSpeed: number;
  readonly vBottle: number;
  readonly vAir0: number;
  readonly pTargetPa: number;
  readonly nozzleArea: number;
  readonly prevBestDistance: number;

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

  sCoM: number;
  sCoP: number;
  sm: number;
  smInitial: number;
  smDry: number;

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
  minX: number;
  minY: number;
  nanDetected: boolean;
  crossedBestRecord: boolean;
  passedMilestoneIds: Set<string>;
  events: GameEvent[];
}

export function sanitizeLaunchParams(
  loadout: Loadout,
  params: LaunchParams
): LaunchParams {
  const { bottle } = resolveLoadout(loadout);
  return {
    angleDeg: clamp(params.angleDeg, C.MIN_ANGLE_DEG, C.MAX_ANGLE_DEG),
    fillRatio: clamp(params.fillRatio, C.MIN_FILL_RATIO, C.MAX_FILL_RATIO),
    targetPressureBar: clamp(
      params.targetPressureBar,
      C.MIN_PRESSURE_BAR,
      bottle.pBurstBar
    ),
  };
}

/**
 * Initialize a pure deterministic flight state.
 * Performs Stage 0 burst evaluation right at ignition.
 */
export function initFlight(
  loadout: Loadout,
  rawParams: LaunchParams,
  options: FlightInitOptions
): { state: FlightState; events: GameEvent[] } {
  const resolved = resolveLoadout(loadout);
  const params = sanitizeLaunchParams(loadout, rawParams);
  const { bottle, nozzle } = resolved;

  const rng = createRng(options.seed ?? 12345);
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

  const vBottle = bottle.volumeL * 0.001;
  const initialWaterMass = vBottle * params.fillRatio * C.RHO_WATER;
  const vAir0 = Math.max(0.05 * vBottle, vBottle - initialWaterMass / C.RHO_WATER);
  const pTargetPa = params.targetPressureBar * C.BAR_TO_PA;
  const nozzleRadius = (nozzle.diameterMm * 0.001) * 0.5;
  const nozzleArea = Math.PI * nozzleRadius * nozzleRadius;
  const theta0 = params.angleDeg * DEG2RAD;

  const initMetrics = computeMassAeroMetrics(
    resolved,
    initialWaterMass,
    false,
    false,
    false
  );
  const dryMetrics = computeMassAeroMetrics(resolved, 0, false, false, false);

  const passedMilestoneIds = new Set<string>(options.reachedMilestones ?? []);

  // Overpressure calculation (Stage 0)
  const over =
    params.targetPressureBar > bottle.pSafeBar
      ? clamp(
          (params.targetPressureBar - bottle.pSafeBar) /
            Math.max(1e-6, bottle.pBurstBar - bottle.pSafeBar),
          0,
          1
        )
      : 0;
  const burstProb = over * over;
  const burstOccurred =
    params.targetPressureBar >= bottle.pBurstBar - 1e-9 ||
    (over > 0 && burstRoll < burstProb);

  // Double-bottle split determination (only if survived burst & over > 0)
  let willSplit = false;
  let splitTime = 0.08;
  if (!burstOccurred && bottle.canSplit && over > 0) {
    const splitProb = clamp(Math.pow(over, 1.5) * 0.85, 0, 0.9);
    if (splitRoll < splitProb) {
      willSplit = true;
      splitTime = 0.02 + clamp(splitTimeRoll, 0, 1) * 0.12;
    }
  }

  const initEvents: GameEvent[] = [];

  const state: FlightState = {
    loadout: { ...loadout },
    resolved,
    launchParams: params,
    windSpeed: options.windSpeed,
    vBottle,
    vAir0,
    pTargetPa,
    nozzleArea,
    prevBestDistance: options.prevBestDistance ?? 0,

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
    pressurePa: pTargetPa + C.P_ATM,
    dPEndPa: 0,
    airTailElapsed: 0,
    airTailDone: burstOccurred,

    sCoM: initMetrics.sCoM,
    sCoP: initMetrics.sCoP,
    sm: initMetrics.sm,
    smInitial: initMetrics.sm,
    smDry: dryMetrics.sm,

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
    minX: 0,
    minY: 0,
    nanDetected: false,
    crossedBestRecord: false,
    passedMilestoneIds,
    events: [],
  };

  if (burstOccurred) {
    const noseSpeed = 5.5 + rng.next() * 3.5;
    const noseAngle = (35 + rng.next() * 30) * DEG2RAD;
    initEvents.push({
      type: 'burst',
      time: 0,
      x: 0,
      y: 0,
      pressureBar: params.targetPressureBar,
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
      pressureBar: params.targetPressureBar,
      fillRatio: params.fillRatio,
      angleDeg: params.angleDeg,
    });
    // Dry launch (0% water) enters air tail immediately
    if (initialWaterMass <= 1e-9) {
      state.dPEndPa = Math.max(0, state.pressurePa - C.P_ATM) * (1 - nozzle.leakLoss);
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
    state.resolved.avionics.hasStage2 &&
    state.airTailDone &&
    state.t >= C.STAGE2_MIN_TIME
  );
}

/**
 * Advance flight physics by one fixed substep dt (default 1/120 s).
 * Purely mutates the passed FlightState object and returns events emitted in this step.
 */
export function stepPhysics(
  state: FlightState,
  input: FlightInput,
  dt: number = C.FIXED_DT
): GameEvent[] {
  if (state.settled) return [];

  const stepEvents: GameEvent[] = [];
  const { bottle, nose, fins, nozzle, avionics } = state.resolved;
  const nextT = state.t + dt;

  // Hard flight ceiling safeguard
  if (nextT >= C.HARD_MAX_FLIGHT_TIME) {
    state.t = nextT;
    state.onGround = true;
    state.y = Math.max(0, state.y);
    state.vx = 0;
    state.vy = 0;
    state.omega = 0;
    state.stage = 'settled';
    state.settled = true;
    stepEvents.push({
      type: 'settle',
      time: state.t,
      xFinal: state.x,
      reason: 'timeout',
    });
    state.events.push(...stepEvents);
    return stepEvents;
  }

  // Stage 2 deploy check (before aero computation so deployed wing takes effect immediately)
  if (input.deployStage2 && canDeployStage2Now(state)) {
    state.stageDeployed = true;
    state.stageDeployPerfect = Math.abs(state.vy) <= C.STAGE2_PERFECT_VY_MAX;
    stepEvents.push({
      type: 'stage_deploy',
      time: state.t,
      x: state.x,
      y: state.y,
      vy: state.vy,
      perfect: state.stageDeployPerfect,
    });
  }

  // Current mass, CoM, CoP, SM, Moment of Inertia
  const metrics = computeMassAeroMetrics(
    state.resolved,
    state.waterMass,
    state.finBroken,
    state.stageDeployed,
    state.stageDeployPerfect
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
      stepEvents.push({
        type: 'settle',
        time: state.t,
        xFinal: state.x,
        reason,
      });
    }

    updateTelemetry(state, stepEvents);
    state.events.push(...stepEvents);
    return stepEvents;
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
      state.stage = 'coasting';
      state.omega = clamp(
        state.omega + state.splitDir * 18.0,
        -C.OMEGA_MAX,
        C.OMEGA_MAX
      );
      stepEvents.push({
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
        state.vBottle - state.waterMass / C.RHO_WATER
      );
      const pAbs =
        (state.pTargetPa + C.P_ATM) * Math.pow(state.vAir0 / vAir, C.GAMMA);
      state.pressurePa = pAbs;
      const dP = Math.max(0, pAbs - C.P_ATM) * (1 - nozzle.leakLoss);
      const vExit = C.C_NOZZLE * Math.sqrt((2 * dP) / C.RHO_WATER);
      const dmRate = C.RHO_WATER * state.nozzleArea * vExit;
      const dmStep = Math.min(state.waterMass, dmRate * dt);
      const dtEff = dmRate > 1e-12 ? dmStep / dmRate : 0;

      if (dtEff > 0) {
        const fThrust = dmRate * vExit * nozzle.thrustBoost;
        // Average thrust over substep via dtEff / dt
        const fThrustStep = fThrust * (dtEff / dt);
        fx += fThrustStep * cosT;
        fy += fThrustStep * sinT;
      }

      state.waterMass = Math.max(0, state.waterMass - dmStep);

      if (state.waterMass <= 1e-9 || dP <= 1) {
        state.waterMass = 0;
        const vAirEnd = state.vBottle;
        const pAbsEnd =
          (state.pTargetPa + C.P_ATM) * Math.pow(state.vAir0 / vAirEnd, C.GAMMA);
        state.pressurePa = pAbsEnd;
        state.dPEndPa = Math.max(0, pAbsEnd - C.P_ATM) * (1 - nozzle.leakLoss);
        state.airTailElapsed = 0;
        state.stage = 'air_tail';
        stepEvents.push({
          type: 'water_empty',
          time: nextT,
          x: state.x,
          y: state.y,
          residualPressurePa: state.dPEndPa,
        });
      }
    }
  } else if (state.stage === 'air_tail') {
    // Stage 1B: Exponentially decaying air tail thrust (0.06s)
    const fTail =
      C.AIR_TAIL_COEFF *
      state.nozzleArea *
      state.dPEndPa *
      Math.exp(-state.airTailElapsed / C.AIR_TAIL_TAU);
    fx += fTail * cosT;
    fy += fTail * sinT;

    state.airTailElapsed += dt;
    state.pressurePa =
      C.P_ATM +
      state.dPEndPa * Math.exp(-state.airTailElapsed / C.AIR_TAIL_TAU);

    if (state.airTailElapsed >= C.AIR_TAIL_DURATION) {
      state.airTailDone = true;
      state.pressurePa = C.P_ATM;
      state.stage = 'coasting';
      stepEvents.push({
        type: 'air_tail_end',
        time: nextT,
        x: state.x,
        y: state.y,
        speed: Math.hypot(state.vx, state.vy),
      });
    }
  }

  // Stage 2: Aerodynamics (active during all airborne motion)
  const vRelX = state.vx - state.windSpeed;
  const vRelY = state.vy;
  const vRel = Math.hypot(vRelX, vRelY);
  const q = 0.5 * C.RHO_AIR * vRel * vRel;
  state.q = q;

  let alpha = 0;
  let qLat = 0;
  let tauAero = 0;

  if (vRel > 1e-4) {
    const phi = Math.atan2(vRelY, vRelX);
    alpha = wrapPi(state.theta - phi);
    state.alpha = alpha;

    const sinA = Math.sin(alpha);
    qLat = q * (0.25 + Math.abs(sinA));
    state.qLat = qLat;

    // Fin snap check
    if (
      !state.finBroken &&
      fins.areaFin > 0 &&
      Number.isFinite(fins.qBreak) &&
      qLat > fins.qBreak
    ) {
      state.finBroken = true;
      state.omega = clamp(
        state.omega + state.finSnapDir * C.FIN_SNAP_OMEGA_IMPULSE,
        -C.OMEGA_MAX,
        C.OMEGA_MAX
      );
      stepEvents.push({
        type: 'fin_snap',
        time: state.t,
        x: state.x,
        y: state.y,
        qLat,
        qBreak: fins.qBreak,
        finId: fins.id,
      });
    }

    // Re-read wing/fin metrics if fin just snapped
    const aeroMetrics = state.finBroken
      ? computeMassAeroMetrics(state.resolved, state.waterMass, true, state.stageDeployed, state.stageDeployPerfect)
      : metrics;

    // Parasitic drag (body + wing airfoil profile drag), reduced when active gyro trims attitude
    const trimDragFactor =
      !state.isSplit && !state.finBroken && avionics.activeTrimDragFactor > 0
        ? avionics.activeTrimDragFactor
        : 1.0;
    const cdBase = Math.max(C.CD_MIN, bottle.cd0 * (1 + nose.cdMod));
    const fDragPara =
      q *
      (aeroMetrics.areaRef * (cdBase + C.C_D_ALPHA * sinA * sinA) +
        aeroMetrics.activeAreaWing * C.C_D_WING) *
      trimDragFactor;

    // Lift & induced drag (only when active wing area > 0)
    let fLift = 0;
    let fDragInd = 0;
    if (aeroMetrics.activeAreaWing > 0) {
      const stallFactor = computeStallFactor(alpha);
      const isNowStalling =
        Math.abs(alpha) * RAD2DEG > C.STALL_START_DEG && q > 20;
      if (isNowStalling !== state.stalling) {
        state.stalling = isNowStalling;
        stepEvents.push({
          type: 'stall_state',
          time: state.t,
          stalling: isNowStalling,
          alphaDeg: alpha * RAD2DEG,
        });
      }

      const cl = C.C_L_SLOPE * Math.sin(2 * alpha) * 0.5 * stallFactor;
      fLift = q * aeroMetrics.activeAreaWing * cl;
      fDragInd =
        (fLift * fLift) /
        Math.max(
          1e-4,
          q * aeroMetrics.activeAreaWing * Math.PI * aeroMetrics.activeArEff
        );
    } else if (state.stalling) {
      state.stalling = false;
      stepEvents.push({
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

    // Aerodynamic restoring/destabilizing torque
    tauAero =
      -q *
      aeroMetrics.areaRef *
      bottle.lengthM *
      C.K_STAB *
      aeroMetrics.sm *
      sinA;
  } else {
    state.alpha = 0;
    state.qLat = 0;
  }

  // Control torque (only after water thrust or anytime with avionics, zero if split)
  let tauCtrl = 0;
  let dampGyro = 0;
  if (avionics.hasPitchControl && !state.isSplit) {
    const pitchIn = clamp(input.pitchInput, -1, 1);
    tauCtrl = pitchIn * (avionics.ctrlTorqueBase + avionics.ctrlTorqueQ * q);
    dampGyro = avionics.gyroDamping;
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

  // Backstop hay bale at x_min = -15.0 m
  if (state.x < C.X_MIN) {
    state.x = C.X_MIN;
    if (state.vx < 0) state.vx = 0;
  }

  // Stage 3: Ground contact check
  if (state.y <= 0) {
    state.y = 0;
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
        if (nose.fragile && !state.noseCrumpled) {
          state.noseCrumpled = true;
          stepEvents.push({
            type: 'nose_crumple',
            time: state.t,
            x: state.x,
            impactSpeed,
            noseId: nose.id,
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
          stepEvents.push({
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
    } else if (state.t > 0.15 && state.stage !== 'water_thrust' && state.stage !== 'air_tail') {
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
    stepEvents.push({
      type: 'settle',
      time: state.t,
      xFinal: state.x,
      reason: 'timeout',
    });
  }

  updateTelemetry(state, stepEvents);
  state.events.push(...stepEvents);
  return stepEvents;
}

function updateTelemetry(state: FlightState, stepEvents: GameEvent[]): void {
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
    // Emergency clamp to prevent runaway corruption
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
    stepEvents.push({
      type: 'cross_best_record',
      time: state.t,
      x: state.x,
      prevBest: state.prevBestDistance,
    });
  }

  // Milestone live events
  for (const m of MILESTONES) {
    if (!state.passedMilestoneIds.has(m.id) && state.x >= m.distance) {
      state.passedMilestoneIds.add(m.id);
      stepEvents.push({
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
 * Used by Vitest suites (U01-U07) and QA headless runner hooks.
 */
export function runHeadlessFlight(
  loadout: Loadout,
  launchParams: LaunchParams,
  options: HeadlessRunOptions = {}
): HeadlessRunResult {
  const { state } = initFlight(loadout, launchParams, {
    windSpeed: options.windSpeed ?? 0,
    seed: options.seed ?? 12345,
    burstRoll: options.burstRoll,
    splitRoll: options.splitRoll,
    splitTimeRoll: options.splitTimeRoll,
    prevBestDistance: options.prevBestDistance ?? 0,
    reachedMilestones: options.reachedMilestones ?? [],
  });

  const maxTime = options.maxSimTime ?? 45;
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

  const result = buildRunResult({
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
    prevBestDistance: options.prevBestDistance ?? 0,
    reachedMilestones: options.reachedMilestones ?? [],
    events: state.events,
  });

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
  };
}
