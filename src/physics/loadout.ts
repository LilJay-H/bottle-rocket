import { PHYSICS_CONSTANTS, resolveLoadout } from '../catalog';
import type {
  Loadout,
  LoadoutEvaluation,
  ResolvedLoadout,
  StabilityLevel,
} from '../types/contracts';

const C = PHYSICS_CONSTANTS;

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
}

/**
 * Pure mass, CoM, CoP, SM, and Moment of Inertia solver (GDD §3.2).
 */
export function computeMassAeroMetrics(
  resolved: ResolvedLoadout,
  waterMass: number,
  finBroken: boolean,
  stageDeployed: boolean,
  stageDeployPerfect: boolean
): MassAeroMetrics {
  const { bottle, nose, fins, nozzle, avionics } = resolved;
  const vBottle = bottle.volumeL * 0.001;
  const maxWaterMass = vBottle * C.RHO_WATER;
  const clampedWater = Math.max(0, Math.min(maxWaterMass, waterMass));
  const fillFrac = maxWaterMass > 0 ? clampedWater / maxWaterMass : 0;

  const sBottle = C.S_BOTTLE_COM;
  const sNose = bottle.anchors.nose;
  const sFin = bottle.anchors.fin;
  const sNozzle = bottle.anchors.nozzle;
  const sAvionics = bottle.anchors.avionics;

  const [sWMin, sWMax] = bottle.waterRange;
  const sWater = sWMin + 0.5 * (sWMax - sWMin) * fillFrac;

  const dryMass =
    bottle.mass + nose.mass + fins.mass + nozzle.mass + avionics.mass;
  const totalMass = dryMass + clampedWater;

  const weightedSum =
    bottle.mass * sBottle +
    nose.mass * sNose +
    fins.mass * sFin +
    nozzle.mass * sNozzle +
    avionics.mass * sAvionics +
    clampedWater * sWater;

  const sCoM = totalMass > 0 ? weightedSum / totalMass : 0.5;

  // Aerodynamic CoP: separate A_fin (s = 0.08) and A_wing (s = 0.38)
  const radius = bottle.diameterM * 0.5;
  const areaRef = Math.PI * radius * radius;

  const activeAreaFin = finBroken
    ? fins.areaFin * C.FIN_SNAP_RESIDUAL_RATIO
    : fins.areaFin;

  let activeAreaWing = finBroken ? 0 : fins.areaWing;
  let activeArEff = fins.arEff;

  if (stageDeployed && !finBroken && avionics.hasStage2) {
    activeAreaWing = Math.min(
      avionics.stage2AreaCap,
      fins.areaWing + avionics.stage2AreaWing
    );
    activeArEff = stageDeployPerfect
      ? avionics.stage2ArEffPerfect
      : avionics.stage2ArEff;
  } else if (!finBroken && activeAreaWing > 0 && avionics.glideArBonus > 1) {
    activeArEff = fins.arEff * avionics.glideArBonus;
  }

  const wBody = areaRef * C.W_BODY_MULT;
  const sBodyCp = C.S_BODY_COP_BASE + nose.copShift;
  const wFin = activeAreaFin * C.W_FIN_MULT;
  const wWing = activeAreaWing * C.W_WING_MULT;
  const wTotal = wBody + wFin + wWing;

  const sCoP =
    wTotal > 0
      ? (wBody * sBodyCp + wFin * C.S_FIN + wWing * C.S_WING) / wTotal
      : sBodyCp;

  const sm = sCoM - sCoP;

  // Moment of inertia around CoM
  const L = bottle.lengthM;
  const dBottle = (sBottle - sCoM) * L;
  const dNose = (sNose - sCoM) * L;
  const dFin = (sFin - sCoM) * L;
  const dNozzle = (sNozzle - sCoM) * L;
  const dAvionics = (sAvionics - sCoM) * L;
  const dWater = (sWater - sCoM) * L;

  const iSum =
    bottle.mass * dBottle * dBottle +
    nose.mass * dNose * dNose +
    fins.mass * dFin * dFin +
    nozzle.mass * dNozzle * dNozzle +
    avionics.mass * dAvionics * dAvionics +
    clampedWater * dWater * dWater +
    C.I_BASE;

  const momentOfInertia = Math.max(C.I_MIN, iSum);

  return {
    dryMass,
    waterMass: clampedWater,
    totalMass,
    areaRef,
    sCoM,
    sCoP,
    sm,
    momentOfInertia,
    activeAreaFin,
    activeAreaWing,
    activeArEff,
  };
}

/**
 * Evaluate a loadout statically (for Workshop preview or Launchpad readout).
 * Default fillRatio = 0 (coasting/dry state, which governs 98% of flight aerodynamics).
 */
export function evaluateLoadout(
  loadout: Loadout,
  fillRatio = 0
): LoadoutEvaluation {
  const resolved = resolveLoadout(loadout);
  const clampedFill = Math.max(0, Math.min(C.MAX_FILL_RATIO, fillRatio));
  const vBottle = resolved.bottle.volumeL * 0.001;
  const waterMass = vBottle * clampedFill * C.RHO_WATER;

  const current = computeMassAeroMetrics(resolved, waterMass, false, false, false);
  const dry =
    clampedFill === 0
      ? current
      : computeMassAeroMetrics(resolved, 0, false, false, false);

  return {
    dryMass: current.dryMass,
    waterMass: current.waterMass,
    totalMass: current.totalMass,
    areaRef: current.areaRef,
    lengthM: resolved.bottle.lengthM,
    sCoM: current.sCoM,
    sCoP: current.sCoP,
    sm: current.sm,
    stability: classifyStability(current.sm),
    sCoMDry: dry.sCoM,
    sCoPDry: dry.sCoP,
    smDry: dry.sm,
    momentOfInertia: current.momentOfInertia,
    pSafeBar: resolved.bottle.pSafeBar,
    pBurstBar: resolved.bottle.pBurstBar,
    hasPitchControl: resolved.avionics.hasPitchControl,
    hasStage2: resolved.avionics.hasStage2,
  };
}
