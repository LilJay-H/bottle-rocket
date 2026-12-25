import { PHYSICS_CONSTANTS, resolveLoadout } from '../catalog';
import {
  bakeRocketSpec,
  computeConservedAirTail,
  getMaterialWettableFactor,
} from '../diy';
import type {
  BakedRocketSpec,
  DiyConfig,
  Loadout,
  LoadoutEvaluation,
  MassAeroScratch,
  ResolvedLoadout,
  StabilityLevel,
  WeatherProfile,
} from '../types/contracts';

const C = PHYSICS_CONSTANTS;

export { computeConservedAirTail, getMaterialWettableFactor };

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
  readonly profileAreaWing: number;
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
    profileAreaWing: 0,
    activeArEff: 3.0,
    qBreakEff: Number.POSITIVE_INFINITY,
    cdWetMult: 1.0,
  };
}

/**
 * Single-source-of-truth wrapper delegating directly to src/diy/ bakeRocketSpec.
 */
export function createDefaultBakedSpec(
  _loadout: Loadout,
  resolved: ResolvedLoadout,
  weather?: WeatherProfile,
  diyPatch?: Partial<DiyConfig>
): BakedRocketSpec {
  return bakeRocketSpec(resolved, diyPatch, undefined, weather);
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
  const finAreaWetMult =
    finWet > 0 ? Math.max(0.1, 1 - C.WET_FIN_AREA_LOSS * finWet) : 1.0;
  const activeAreaFin = finBroken
    ? spec.areaFinBase * C.FIN_SNAP_RESIDUAL_RATIO
    : spec.areaFinBase * finAreaWetMult;

  let activeAreaWing = finBroken ? 0 : spec.areaWingBase;
  let profileAreaWing = activeAreaWing;
  let activeArEff = spec.arEffBase;

  if (stageDeployed && !finBroken && spec.hasStage2) {
    // Overlapping wings lose effective lift area, but both surfaces incur profile drag.
    profileAreaWing += spec.stage2AreaWing;
    activeAreaWing = Math.min(spec.stage2AreaCap, profileAreaWing);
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
    ? spec.qBreakBasePa *
      (finWet > 0 ? Math.max(0.1, 1 - C.WET_QBREAK_LOSS * finWet) : 1.0)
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
  out.profileAreaWing = profileAreaWing;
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
  const spec = bakeRocketSpec(resolved);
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
 * Reuses the exact same bakeRocketSpec pipeline as initFlight so preview and launch are 100% identical.
 */
export function evaluateLoadout(
  loadout: Loadout,
  fillRatio = 0,
  weather?: WeatherProfile,
  diyPatch?: Partial<DiyConfig>
): LoadoutEvaluation {
  const resolved = resolveLoadout(loadout);
  const spec = bakeRocketSpec(resolved, diyPatch, undefined, weather);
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
