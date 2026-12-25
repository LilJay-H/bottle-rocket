import {
  DEFAULT_DIY_CONFIG,
  DIY_BOUNDS,
  PHYSICS_CONSTANTS,
  getPropellant,
  resolveLoadout,
} from '../catalog';
import type {
  BakedRocketSpec,
  DiyConfig,
  Loadout,
  LoadoutEvaluation,
  MassAeroScratch,
  PartMaterial,
  ResolvedLoadout,
  StabilityLevel,
  WeatherProfile,
} from '../types/contracts';

const C = PHYSICS_CONSTANTS;
const DEG2RAD = Math.PI / 180;

function clampLocal(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function classifyStability(sm: number): StabilityLevel {
  if (sm > C.SM_GREEN_MIN) return 'green';
  if (sm < C.SM_RED_MAX) return 'red';
  return 'yellow';
}

export interface MassAeroMetrics {
  readonly dryMass: number;
  readonly waterMass: number;
  readonly totalMass: number;
  readonly areaRef: number;
  readonly sCoM: number;
  readonly sCoP: number;
  readonly sm: number;
  readonly momentOfInertia: number;
  readonly activeAreaFin: number;
  readonly activeAreaWing: number;
  readonly activeArEff: number;
  readonly qBreakEff?: number;
  readonly cdWetMult?: number;
}

export function createMassAeroScratch(): MassAeroScratch {
  return {
    dryMass: 0,
    waterMass: 0,
    totalMass: 0,
    areaRef: 0,
    sCoM: 0.5,
    sCoP: 0.5,
    sm: 0,
    momentOfInertia: C.I_MIN,
    activeAreaFin: 0,
    activeAreaWing: 0,
    activeArEff: 3.0,
    qBreakEff: Number.POSITIVE_INFINITY,
    cdWetMult: 1.0,
  };
}

export function getMaterialWettableFactor(material?: PartMaterial): number {
  if (material === 'paper') return 1.0;
  if (material === 'balsa') return C.WET_BALSA_FACTOR;
  return 0;
}

/**
 * Area-conserved air tail time constant (v1.5 §3.3).
 * At reference 10mm bore (A_NOZ_REF), tauTail === 0.03s and duration === 0.06s (100% M1 equivalent).
 */
export function computeConservedAirTail(nozzleAreaM2: number): {
  readonly tauSec: number;
  readonly durationSec: number;
} {
  const safeArea = Math.max(1e-12, nozzleAreaM2);
  const tauSec = clampLocal(
    C.AIR_TAIL_TAU * (C.A_NOZ_REF / safeArea),
    C.AIR_TAIL_TAU_MIN,
    C.AIR_TAIL_TAU_MAX
  );
  return {
    tauSec,
    durationSec: 2 * tauSec,
  };
}

/**
 * Build a default M1-equivalent BakedRocketSpec (with Slice 0-1 weather & waterproof/rail support).
 * Slice 2 will plug in the full src/diy/ modifier pipeline on top of this same BakedRocketSpec contract.
 */
export function createDefaultBakedSpec(
  loadout: Loadout,
  resolved: ResolvedLoadout,
  weather?: WeatherProfile,
  diyPatch?: Partial<DiyConfig>
): BakedRocketSpec {
  const { bottle, nose, fins, nozzle, avionics } = resolved;

  const diy: DiyConfig = {
    ...DEFAULT_DIY_CONFIG,
    ...(diyPatch ?? {}),
  };

  // Clamp basic DIY bounds safely
  const ballastMassKg = clampLocal(
    diy.ballastMassKg,
    DIY_BOUNDS.ballast.minKg,
    DIY_BOUNDS.ballast.maxKg
  );
  const ballastS = clampLocal(
    diy.ballastS,
    DIY_BOUNDS.ballast.minS,
    DIY_BOUNDS.ballast.maxS
  );
  const finScale = clampLocal(
    diy.finScale,
    DIY_BOUNDS.fin.minScale,
    DIY_BOUNDS.fin.maxScale
  );
  const wingIncDeg = clampLocal(
    diy.wingIncDeg,
    DIY_BOUNDS.fin.wingIncMinDeg,
    DIY_BOUNDS.fin.wingIncMaxDeg
  );
  const trimDeg = clampLocal(
    diy.trimDeg,
    DIY_BOUNDS.fin.trimMinDeg,
    DIY_BOUNDS.fin.trimMaxDeg
  );
  const tapeWraps = (diy.tapeWraps === 1 || diy.tapeWraps === 2
    ? diy.tapeWraps
    : 0) as 0 | 1 | 2;
  const waterproofTape = Boolean(diy.waterproofTape);
  const launchRailLengthM = clampLocal(
    diy.launchRailLengthM,
    DIY_BOUNDS.launchRail.minM,
    DIY_BOUNDS.launchRail.maxM
  );

  const propellant = getPropellant(diy.propellantId);

  const nozzleDiameterMm =
    diy.nozzleBoreMm !== null && Number.isFinite(diy.nozzleBoreMm)
      ? clampLocal(
          diy.nozzleBoreMm,
          nozzle.boreMinMm ?? DIY_BOUNDS.nozzleBore.minMm,
          nozzle.boreMaxMm ?? DIY_BOUNDS.nozzleBore.maxMm
        )
      : nozzle.diameterMm;

  const nozzleRadius = nozzleDiameterMm * 0.001 * 0.5;
  const nozzleAreaM2 = Math.PI * nozzleRadius * nozzleRadius;
  const airTail = computeConservedAirTail(nozzleAreaM2);

  const radius = bottle.diameterM * 0.5;
  const areaRef = Math.PI * radius * radius;
  const volumeM3 = bottle.volumeL * 0.001;

  // Tape reinforcement & waterproofing mass/drag/pressure adjustments
  const tapeMassKg =
    tapeWraps * DIY_BOUNDS.tape.massPerWrapKg +
    (waterproofTape ? DIY_BOUNDS.tape.waterproofMassKg : 0);
  const tapeCdAdd = tapeWraps * DIY_BOUNDS.tape.cdAddPerWrap;
  const tapePSafeBonus = DIY_BOUNDS.tape.pSafeBonusBar[tapeWraps] ?? 0;
  const splitProbMult = Math.max(
    0.1,
    1 - tapeWraps * DIY_BOUNDS.tape.splitProbReductionPerWrap
  );

  const weatherPSafeMult = weather ? weather.pSafeMult : 1.0;
  const weatherPSafeDelta = weather ? weather.pSafeDeltaBar : 0;

  const basePSafeWithWeather =
    bottle.pSafeBar * weatherPSafeMult + weatherPSafeDelta + tapePSafeBonus;
  const pSafeEffBar = Math.max(C.MIN_PRESSURE_BAR, basePSafeWithWeather);
  const pressureShift = pSafeEffBar - bottle.pSafeBar;
  const pBurstEffBar = Math.max(pSafeEffBar + 0.25, bottle.pBurstBar + pressureShift);

  const finsMassKg = fins.mass * finScale;
  const baseDryMassKg =
    bottle.mass +
    nose.mass +
    finsMassKg +
    nozzle.mass +
    avionics.mass +
    ballastMassKg +
    tapeMassKg;

  const noseWettableFactor = getMaterialWettableFactor(nose.material);
  const finWettableFactor = getMaterialWettableFactor(fins.material);
  const hasWettablePart = noseWettableFactor > 0 || finWettableFactor > 0;
  const waterproofFactor = waterproofTape ? C.WET_WATERPROOF_FACTOR : 1.0;

  const cdBase = Math.max(C.CD_MIN, (bottle.cd0 + tapeCdAdd) * (1 + nose.cdMod));

  return {
    loadout: { ...loadout },
    resolved,
    diy: {
      ballastMassKg,
      ballastS,
      finScale,
      wingIncDeg,
      trimDeg,
      nozzleBoreMm: diy.nozzleBoreMm,
      tapeWraps,
      waterproofTape,
      propellantId: propellant.id,
      launchRailLengthM,
    },
    propellant,

    bottleMassKg: bottle.mass,
    noseMassKg: nose.mass,
    finsMassKg,
    nozzleMassKg: nozzle.mass,
    avionicsMassKg: avionics.mass,
    ballastMassKg,
    ballastS,
    tapeMassKg,
    tapeS: DIY_BOUNDS.tape.sTape,
    baseDryMassKg,

    volumeM3,
    lengthM: bottle.lengthM,
    diameterM: bottle.diameterM,
    areaRef,
    waterRange: bottle.waterRange,
    anchors: bottle.anchors,

    noseWettableFactor,
    finWettableFactor,
    hasWettablePart,
    waterproofFactor,

    nozzleDiameterMm,
    nozzleAreaM2,
    nozzleLeakLoss: nozzle.leakLoss,
    nozzleThrustBoost: nozzle.thrustBoost,
    nozzleCdEff: C.C_NOZZLE * propellant.nozzleCdMod,
    propellantDensityKgM3: propellant.densityKgM3,
    chemPressureBar: propellant.chemPressureBar,
    airTailTauSec: airTail.tauSec,
    airTailDurationSec: airTail.durationSec,

    pSafeEffBar,
    pBurstEffBar,
    canSplit: bottle.canSplit,
    splitProbMult,
    qBreakBasePa: fins.qBreak,

    cdBase,
    copShift: nose.copShift,
    areaFinBase: fins.areaFin * finScale,
    areaWingBase: fins.areaWing * finScale,
    arEffBase: fins.arEff,
    wingIncRad: wingIncDeg * DEG2RAD,
    trimRad: trimDeg * DEG2RAD,
    launchRailLengthM,

    hasPitchControl: avionics.hasPitchControl,
    hasStage2: avionics.hasStage2,
    ctrlTorqueBase: avionics.ctrlTorqueBase,
    ctrlTorqueQ: avionics.ctrlTorqueQ,
    gyroDamping: avionics.gyroDamping,
    activeTrimDragFactor: avionics.activeTrimDragFactor,
    glideArBonus: avionics.glideArBonus,
    stage2AreaWing: avionics.stage2AreaWing,
    stage2AreaCap: avionics.stage2AreaCap,
    stage2ArEff: avionics.stage2ArEff,
    stage2ArEffPerfect: avionics.stage2ArEffPerfect,
    noseFragile: nose.fragile,
  };
}

/**
 * Zero-GC in-place mass, CoM, CoP, SM, Moment of Inertia & wetting solver.
 * Writes directly into the pre-allocated MassAeroScratch buffer.
 */
export function computeMassAeroMetricsInto(
  spec: BakedRocketSpec,
  waterMass: number,
  wetness: number,
  finBroken: boolean,
  stageDeployed: boolean,
  stageDeployPerfect: boolean,
  out: MassAeroScratch
): MassAeroScratch {
  const maxWaterMass = spec.volumeM3 * spec.propellantDensityKgM3;
  const clampedWater =
    waterMass <= 0 ? 0 : waterMass >= maxWaterMass ? maxWaterMass : waterMass;
  const fillFrac = maxWaterMass > 0 ? clampedWater / maxWaterMass : 0;

  const wetClamped = wetness <= 0 ? 0 : wetness >= 1 ? 1 : wetness;
  const noseWet = wetClamped * spec.noseWettableFactor;
  const finWet = wetClamped * spec.finWettableFactor;

  const noseMass = spec.noseMassKg * (1 + C.WET_MASS_MULT * noseWet);
  const finsMass = spec.finsMassKg * (1 + C.WET_MASS_MULT * finWet);

  const sBottle = C.S_BOTTLE_COM;
  const sNose = spec.anchors.nose;
  const sFin = spec.anchors.fin;
  const sNozzle = spec.anchors.nozzle;
  const sAvionics = spec.anchors.avionics;
  const sBallast = spec.ballastS;
  const sTape = spec.tapeS;

  const sWMin = spec.waterRange[0];
  const sWMax = spec.waterRange[1];
  const sWater = sWMin + 0.5 * (sWMax - sWMin) * fillFrac;

  const dryMass =
    spec.bottleMassKg +
    noseMass +
    finsMass +
    spec.nozzleMassKg +
    spec.avionicsMassKg +
    spec.ballastMassKg +
    spec.tapeMassKg;
  const totalMass = dryMass + clampedWater;

  const weightedSum =
    spec.bottleMassKg * sBottle +
    noseMass * sNose +
    finsMass * sFin +
    spec.nozzleMassKg * sNozzle +
    spec.avionicsMassKg * sAvionics +
    spec.ballastMassKg * sBallast +
    spec.tapeMassKg * sTape +
    clampedWater * sWater;

  const sCoM = totalMass > 0 ? weightedSum / totalMass : 0.5;

  // Wetness reduces effective fin area & structural qBreak for paper/balsa fins
  const finAreaWetMult = finWet > 0 ? Math.max(0.1, 1 - C.WET_FIN_AREA_LOSS * finWet) : 1.0;
  const activeAreaFin = finBroken
    ? spec.areaFinBase * C.FIN_SNAP_RESIDUAL_RATIO
    : spec.areaFinBase * finAreaWetMult;

  let activeAreaWing = finBroken ? 0 : spec.areaWingBase;
  let activeArEff = spec.arEffBase;

  if (stageDeployed && !finBroken && spec.hasStage2) {
    activeAreaWing = Math.min(
      spec.stage2AreaCap,
      spec.areaWingBase + spec.stage2AreaWing
    );
    activeArEff = stageDeployPerfect
      ? spec.stage2ArEffPerfect
      : spec.stage2ArEff;
  } else if (!finBroken && activeAreaWing > 0 && spec.glideArBonus > 1) {
    activeArEff = spec.arEffBase * spec.glideArBonus;
  }

  const wBody = spec.areaRef * C.W_BODY_MULT;
  const sBodyCp = C.S_BODY_COP_BASE + spec.copShift;
  const wFin = activeAreaFin * C.W_FIN_MULT;
  const wWing = activeAreaWing * C.W_WING_MULT;
  const wTotal = wBody + wFin + wWing;

  const sCoP =
    wTotal > 0
      ? (wBody * sBodyCp + wFin * C.S_FIN + wWing * C.S_WING) / wTotal
      : sBodyCp;

  const sm = sCoM - sCoP;

  const L = spec.lengthM;
  const dBottle = (sBottle - sCoM) * L;
  const dNose = (sNose - sCoM) * L;
  const dFin = (sFin - sCoM) * L;
  const dNozzle = (sNozzle - sCoM) * L;
  const dAvionics = (sAvionics - sCoM) * L;
  const dBallast = (sBallast - sCoM) * L;
  const dTape = (sTape - sCoM) * L;
  const dWater = (sWater - sCoM) * L;

  const iSum =
    spec.bottleMassKg * dBottle * dBottle +
    noseMass * dNose * dNose +
    finsMass * dFin * dFin +
    spec.nozzleMassKg * dNozzle * dNozzle +
    spec.avionicsMassKg * dAvionics * dAvionics +
    spec.ballastMassKg * dBallast * dBallast +
    spec.tapeMassKg * dTape * dTape +
    clampedWater * dWater * dWater +
    C.I_BASE;

  const momentOfInertia = iSum > C.I_MIN ? iSum : C.I_MIN;

  const qBreakEff = Number.isFinite(spec.qBreakBasePa)
    ? spec.qBreakBasePa * (finWet > 0 ? Math.max(0.1, 1 - C.WET_QBREAK_LOSS * finWet) : 1.0)
    : Number.POSITIVE_INFINITY;

  const maxPartWet = noseWet > finWet ? noseWet : finWet;
  const cdWetMult = maxPartWet > 0 ? 1 + C.WET_CD_INCREASE * maxPartWet : 1.0;

  out.dryMass = dryMass;
  out.waterMass = clampedWater;
  out.totalMass = totalMass;
  out.areaRef = spec.areaRef;
  out.sCoM = sCoM;
  out.sCoP = sCoP;
  out.sm = sm;
  out.momentOfInertia = momentOfInertia;
  out.activeAreaFin = activeAreaFin;
  out.activeAreaWing = activeAreaWing;
  out.activeArEff = activeArEff;
  out.qBreakEff = qBreakEff;
  out.cdWetMult = cdWetMult;
  return out;
}

/**
 * Pure mass, CoM, CoP, SM, and Moment of Inertia solver (M1 backward-compatible wrapper).
 */
export function computeMassAeroMetrics(
  resolved: ResolvedLoadout,
  waterMass: number,
  finBroken: boolean,
  stageDeployed: boolean,
  stageDeployPerfect: boolean
): MassAeroMetrics {
  const loadout: Loadout = {
    bottle: resolved.bottle.id,
    nose: resolved.nose.id,
    fins: resolved.fins.id,
    nozzle: resolved.nozzle.id,
    avionics: resolved.avionics.id,
  };
  const spec = createDefaultBakedSpec(loadout, resolved);
  const scratch = createMassAeroScratch();
  computeMassAeroMetricsInto(
    spec,
    waterMass,
    0,
    finBroken,
    stageDeployed,
    stageDeployPerfect,
    scratch
  );
  return { ...scratch };
}

/**
 * Evaluate a loadout statically (for Workshop preview or Launchpad readout).
 * Default fillRatio = 0 (coasting/dry state, which governs 98% of flight aerodynamics).
 */
export function evaluateLoadout(
  loadout: Loadout,
  fillRatio = 0,
  weather?: WeatherProfile,
  diyPatch?: Partial<DiyConfig>
): LoadoutEvaluation {
  const resolved = resolveLoadout(loadout);
  const spec = createDefaultBakedSpec(loadout, resolved, weather, diyPatch);
  const clampedFill = Math.max(0, Math.min(C.MAX_FILL_RATIO, fillRatio));
  const waterMass = spec.volumeM3 * clampedFill * spec.propellantDensityKgM3;

  const current = createMassAeroScratch();
  computeMassAeroMetricsInto(spec, waterMass, 0, false, false, false, current);

  const dry =
    clampedFill === 0
      ? current
      : computeMassAeroMetricsInto(
          spec,
          0,
          0,
          false,
          false,
          false,
          createMassAeroScratch()
        );

  return {
    dryMass: current.dryMass,
    waterMass: current.waterMass,
    totalMass: current.totalMass,
    areaRef: current.areaRef,
    lengthM: spec.lengthM,
    sCoM: current.sCoM,
    sCoP: current.sCoP,
    sm: current.sm,
    stability: classifyStability(current.sm),
    sCoMDry: dry.sCoM,
    sCoPDry: dry.sCoP,
    smDry: dry.sm,
    momentOfInertia: current.momentOfInertia,
    pSafeBar: spec.pSafeEffBar,
    pBurstBar: spec.pBurstEffBar,
    hasPitchControl: spec.hasPitchControl,
    hasStage2: spec.hasStage2,
  };
}
