import {
  DEFAULT_DIY_CONFIG,
  DIY_BOUNDS,
  PHYSICS_CONSTANTS,
  getPropellant,
} from '../catalog';
import type {
  BakedRocketSpec,
  DiyConfig,
  Loadout,
  PartMaterial,
  PropellantDef,
  ResolvedLoadout,
  WeatherProfile,
} from '../types/contracts';

const C = PHYSICS_CONSTANTS;
const DEG2RAD = Math.PI / 180;

function clampLocal(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function getMaterialWettableFactor(material?: PartMaterial): number {
  if (material === 'paper') return 1.0;
  if (material === 'balsa') return C.WET_BALSA_FACTOR;
  return 0;
}

/**
 * Area-conserved air tail time constant (v1.5 tech proposal §3.3).
 * Ensures integral(F_tail dt) stays conserved across nozzle bores;
 * at 10mm reference bore (A_NOZ_REF), tau === 0.03s and duration === 0.06s (100% M1 equivalent).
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
 * Accumulator for data-driven modifier math:
 * Final = clamp((Base + flat) * (1 + pctAdd) * pctMult, min, max)
 */
interface StatChannel {
  base: number;
  flat: number;
  pctAdd: number;
  pctMult: number;
}

function makeStat(base: number): StatChannel {
  return { base, flat: 0, pctAdd: 0, pctMult: 1 };
}

function resolveStat(ch: StatChannel, min: number, max: number): number {
  const val = (ch.base + ch.flat) * (1 + ch.pctAdd) * ch.pctMult;
  return clampLocal(val, min, max);
}

interface RocketSpecDraft {
  readonly loadout: Readonly<Loadout>;
  readonly resolved: ResolvedLoadout;
  readonly diy: DiyConfig;
  readonly propellant: PropellantDef;
  readonly enforceUiBounds: boolean;

  ballastMassKg: number;
  ballastS: number;
  tapeMassKg: number;
  tapeS: number;
  waterproofFactor: number;

  bottleCd0: StatChannel;
  pSafeBar: StatChannel;
  pBurstBar: StatChannel;
  splitProbMult: StatChannel;

  nozzleDiameterMm: number;
  nozzleCdEff: StatChannel;
  propellantDensityKgM3: number;
  chemPressureBar: number;

  finScale: number;
  wingIncDeg: number;
  trimDeg: number;
  launchRailLengthM: number;
}

type SpecModifier = (draft: RocketSpecDraft, weather?: WeatherProfile) => void;

const applyBallastModifier: SpecModifier = (draft) => {
  const mass = Number.isFinite(draft.diy.ballastMassKg)
    ? clampLocal(draft.diy.ballastMassKg, DIY_BOUNDS.ballast.minKg, DIY_BOUNDS.ballast.maxKg)
    : 0;
  const s = Number.isFinite(draft.diy.ballastS)
    ? clampLocal(draft.diy.ballastS, DIY_BOUNDS.ballast.minS, DIY_BOUNDS.ballast.maxS)
    : DIY_BOUNDS.ballast.defaultS;
  draft.ballastMassKg = mass;
  draft.ballastS = s;
  draft.diy.ballastMassKg = mass;
  draft.diy.ballastS = s;
};

const applyTapeModifier: SpecModifier = (draft) => {
  const wraps = (
    draft.diy.tapeWraps === 1 || draft.diy.tapeWraps === 2 ? draft.diy.tapeWraps : 0
  ) as 0 | 1 | 2;
  const waterproof = Boolean(draft.diy.waterproofTape);
  draft.diy.tapeWraps = wraps;
  draft.diy.waterproofTape = waterproof;

  draft.tapeMassKg =
    wraps * DIY_BOUNDS.tape.massPerWrapKg +
    (waterproof ? DIY_BOUNDS.tape.waterproofMassKg : 0);
  draft.tapeS = DIY_BOUNDS.tape.sTape;
  draft.bottleCd0.flat += wraps * DIY_BOUNDS.tape.cdAddPerWrap;

  const pBonus = DIY_BOUNDS.tape.pSafeBonusBar[wraps] ?? 0;
  draft.pSafeBar.flat += pBonus;
  draft.pBurstBar.flat += pBonus;
  draft.splitProbMult.pctAdd -= wraps * DIY_BOUNDS.tape.splitProbReductionPerWrap;

  draft.waterproofFactor = waterproof ? C.WET_WATERPROOF_FACTOR : 1.0;
};

const applyNozzleBoreModifier: SpecModifier = (draft) => {
  const { nozzle } = draft.resolved;
  const rawBore = draft.diy.nozzleBoreMm;
  if (rawBore !== null && rawBore !== undefined && Number.isFinite(rawBore)) {
    const minMm = draft.enforceUiBounds
      ? nozzle.boreMinMm ?? DIY_BOUNDS.nozzleBore.minMm
      : 3.0;
    const maxMm = draft.enforceUiBounds
      ? nozzle.boreMaxMm ?? DIY_BOUNDS.nozzleBore.maxMm
      : 24.0;
    draft.nozzleDiameterMm = clampLocal(rawBore, minMm, maxMm);
    draft.diy.nozzleBoreMm = draft.nozzleDiameterMm;
  } else {
    draft.nozzleDiameterMm = nozzle.diameterMm;
    draft.diy.nozzleBoreMm = null;
  }
};

const applyPropellantModifier: SpecModifier = (draft) => {
  const prop = draft.propellant;
  draft.propellantDensityKgM3 = prop.densityKgM3;
  draft.nozzleCdEff.pctMult *= prop.nozzleCdMod;
  draft.chemPressureBar = prop.chemPressureBar;
  draft.diy.propellantId = prop.id;
};

const applyFinAeroAndRailModifier: SpecModifier = (draft) => {
  const finScale = Number.isFinite(draft.diy.finScale)
    ? clampLocal(draft.diy.finScale, DIY_BOUNDS.fin.minScale, DIY_BOUNDS.fin.maxScale)
    : 1.0;
  const wingIncMax = draft.enforceUiBounds ? DIY_BOUNDS.fin.wingIncMaxDeg : 10.0;
  const wingIncDeg = Number.isFinite(draft.diy.wingIncDeg)
    ? clampLocal(draft.diy.wingIncDeg, DIY_BOUNDS.fin.wingIncMinDeg, wingIncMax)
    : 0;
  const trimMin = draft.enforceUiBounds ? DIY_BOUNDS.fin.trimMinDeg : -20.0;
  const trimMax = draft.enforceUiBounds ? DIY_BOUNDS.fin.trimMaxDeg : 20.0;
  const trimDeg = Number.isFinite(draft.diy.trimDeg)
    ? clampLocal(draft.diy.trimDeg, trimMin, trimMax)
    : 0;
  const railLen = Number.isFinite(draft.diy.launchRailLengthM)
    ? clampLocal(
        draft.diy.launchRailLengthM,
        DIY_BOUNDS.launchRail.minM,
        DIY_BOUNDS.launchRail.maxM
      )
    : DIY_BOUNDS.launchRail.defaultM;

  draft.finScale = finScale;
  draft.wingIncDeg = wingIncDeg;
  draft.trimDeg = trimDeg;
  draft.launchRailLengthM = railLen;

  draft.diy.finScale = finScale;
  draft.diy.wingIncDeg = wingIncDeg;
  draft.diy.trimDeg = trimDeg;
  draft.diy.launchRailLengthM = railLen;
};

const applyWeatherSpecModifier: SpecModifier = (draft, weather) => {
  if (!weather) return;
  const { bottle } = draft.resolved;
  // Weather pressure shift applies relative to the bottle's base safe pressure
  // (clear_hot: pSafeDeltaBar < 0; drizzle: pSafeMult = 1.08 -> +8%)
  const weatherSafeShift =
    bottle.pSafeBar * (weather.pSafeMult - 1.0) + weather.pSafeDeltaBar;
  draft.pSafeBar.flat += weatherSafeShift;
  draft.pBurstBar.flat += weatherSafeShift;
};

const MODIFIER_PIPELINE: readonly SpecModifier[] = Object.freeze([
  applyBallastModifier,
  applyTapeModifier,
  applyNozzleBoreModifier,
  applyPropellantModifier,
  applyFinAeroAndRailModifier,
  applyWeatherSpecModifier,
]);

export interface BakeSpecOptions {
  readonly enforceUiBounds?: boolean;
}

/**
 * Pure data-driven modifier pipeline:
 * (ResolvedLoadout + DiyConfig + PropellantDef + WeatherProfile) -> immutable BakedRocketSpec.
 * Single source of truth for BOTH Workshop evaluation (CoM/CoP/SM/pSafe) AND 120Hz Flight physics.
 */
export function bakeRocketSpec(
  resolved: ResolvedLoadout,
  diyPatch?: Partial<DiyConfig>,
  propellantOverride?: PropellantDef,
  weather?: WeatherProfile,
  options: BakeSpecOptions = {}
): BakedRocketSpec {
  const { bottle, nose, fins, nozzle, avionics } = resolved;
  const diy: DiyConfig = {
    ...DEFAULT_DIY_CONFIG,
    ...(diyPatch ?? {}),
  };
  const propellant = propellantOverride ?? getPropellant(diy.propellantId);
  const loadout: Loadout = {
    bottle: bottle.id,
    nose: nose.id,
    fins: fins.id,
    nozzle: nozzle.id,
    avionics: avionics.id,
  };

  const draft: RocketSpecDraft = {
    loadout,
    resolved,
    diy,
    propellant,
    enforceUiBounds: Boolean(options.enforceUiBounds),

    ballastMassKg: 0,
    ballastS: DIY_BOUNDS.ballast.defaultS,
    tapeMassKg: 0,
    tapeS: DIY_BOUNDS.tape.sTape,
    waterproofFactor: 1.0,

    bottleCd0: makeStat(bottle.cd0),
    pSafeBar: makeStat(bottle.pSafeBar),
    pBurstBar: makeStat(bottle.pBurstBar),
    splitProbMult: makeStat(1.0),

    nozzleDiameterMm: nozzle.diameterMm,
    nozzleCdEff: makeStat(C.C_NOZZLE),
    propellantDensityKgM3: C.RHO_WATER,
    chemPressureBar: 0,

    finScale: 1.0,
    wingIncDeg: 0,
    trimDeg: 0,
    launchRailLengthM: DIY_BOUNDS.launchRail.defaultM,
  };

  for (let i = 0; i < MODIFIER_PIPELINE.length; i++) {
    MODIFIER_PIPELINE[i](draft, weather);
  }

  const radius = bottle.diameterM * 0.5;
  const areaRef = Math.PI * radius * radius;
  const volumeM3 = bottle.volumeL * 0.001;

  const nozzleRadius = draft.nozzleDiameterMm * 0.001 * 0.5;
  const nozzleAreaM2 = Math.PI * nozzleRadius * nozzleRadius;
  const airTail = computeConservedAirTail(nozzleAreaM2);

  const pSafeEffBar = resolveStat(draft.pSafeBar, C.MIN_PRESSURE_BAR, 30);
  const pBurstEffBar = Math.max(
    pSafeEffBar + 0.25,
    resolveStat(draft.pBurstBar, C.MIN_PRESSURE_BAR + 0.25, 35)
  );
  const splitProbMult = resolveStat(draft.splitProbMult, 0.1, 1.0);

  const bottleCd0Eff = resolveStat(draft.bottleCd0, 0.05, 2.0);
  const cdBase = Math.max(C.CD_MIN, bottleCd0Eff * (1 + nose.cdMod));
  const nozzleCdEff = resolveStat(draft.nozzleCdEff, 0.2, 1.1);

  const finsMassKg = fins.mass * draft.finScale;
  const baseDryMassKg =
    bottle.mass +
    nose.mass +
    finsMassKg +
    nozzle.mass +
    avionics.mass +
    draft.ballastMassKg +
    draft.tapeMassKg;

  const noseWettableFactor = getMaterialWettableFactor(nose.material);
  const finWettableFactor = getMaterialWettableFactor(fins.material);
  const hasWettablePart = noseWettableFactor > 0 || finWettableFactor > 0;

  return Object.freeze({
    loadout: Object.freeze({ ...loadout }),
    resolved,
    diy: Object.freeze({ ...draft.diy }),
    propellant,

    bottleMassKg: bottle.mass,
    noseMassKg: nose.mass,
    finsMassKg,
    nozzleMassKg: nozzle.mass,
    avionicsMassKg: avionics.mass,
    ballastMassKg: draft.ballastMassKg,
    ballastS: draft.ballastS,
    tapeMassKg: draft.tapeMassKg,
    tapeS: draft.tapeS,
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
    waterproofFactor: draft.waterproofFactor,

    nozzleDiameterMm: draft.nozzleDiameterMm,
    nozzleAreaM2,
    nozzleLeakLoss: nozzle.leakLoss,
    nozzleThrustBoost: nozzle.thrustBoost,
    nozzleCdEff,
    propellantDensityKgM3: draft.propellantDensityKgM3,
    chemPressureBar: draft.chemPressureBar,
    airTailTauSec: airTail.tauSec,
    airTailDurationSec: airTail.durationSec,

    pSafeEffBar,
    pBurstEffBar,
    canSplit: bottle.canSplit,
    splitProbMult,
    qBreakBasePa: fins.qBreak,

    cdBase,
    copShift: nose.copShift,
    areaFinBase: fins.areaFin * draft.finScale,
    areaWingBase: fins.areaWing * draft.finScale,
    arEffBase: fins.arEff,
    wingIncRad: draft.wingIncDeg * DEG2RAD,
    trimRad: draft.trimDeg * DEG2RAD,
    launchRailLengthM: draft.launchRailLengthM,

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
  });
}
