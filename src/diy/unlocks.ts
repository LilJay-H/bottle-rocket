import {
  DEFAULT_DIY_CONFIG,
  DEFAULT_PROPELLANT_ID,
  DIY_BOUNDS,
  PROPELLANTS_BY_ID,
} from '../catalog';
import type {
  DiyConfig,
  DiyUnlockState,
  NozzlePart,
  PropellantId,
} from '../types/contracts';

function clampLocal(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function snapNearest(value: number, options: readonly number[]): number {
  let best = options[0];
  let bestDist = Math.abs(value - best);
  for (let i = 1; i < options.length; i++) {
    const d = Math.abs(value - options[i]);
    if (d < bestDist) {
      bestDist = d;
      best = options[i];
    }
  }
  return best;
}

/**
 * Compute staged DIY unlock state strictly per GDD v1.5 §3.1:
 * - HWM >= 0m: ballast rail, structural tape wraps, waterproof seal
 * - HWM >= 25m: 5-step hand nozzle drilling & 5 propellants
 * - HWM >= 60m: fin trim/scale/incidence & launch rail length
 */
export function getDiyUnlockState(
  hwmM: number,
  unlockAll = false
): DiyUnlockState {
  if (unlockAll) {
    return Object.freeze({
      ballast: true,
      tape: true,
      waterproof: true,
      nozzleBore: true,
      propellant: true,
      finTrim: true,
      launchRail: true,
    });
  }

  const best = Number.isFinite(hwmM) ? Math.max(0, hwmM) : 0;
  return Object.freeze({
    ballast: best >= DIY_BOUNDS.ballast.unlockHwmM,
    tape: best >= DIY_BOUNDS.tape.unlockHwmM,
    waterproof: best >= DIY_BOUNDS.tape.unlockHwmM,
    nozzleBore: best >= DIY_BOUNDS.nozzleBore.unlockHwmM,
    propellant: best >= DIY_BOUNDS.propellant.unlockHwmM,
    finTrim: best >= DIY_BOUNDS.fin.unlockHwmM,
    launchRail: best >= DIY_BOUNDS.launchRail.unlockHwmM,
  });
}

/**
 * Sanitize DIY config for interactive player / UI state, enforcing unlock gates and UI bounds.
 */
export function sanitizeDiyForPlayer(
  raw: Partial<DiyConfig> | undefined,
  hwmM: number,
  unlockAll = false,
  nozzle?: NozzlePart
): DiyConfig {
  const merged: DiyConfig = {
    ...DEFAULT_DIY_CONFIG,
    ...(raw ?? {}),
  };
  const unlocks = getDiyUnlockState(hwmM, unlockAll);

  // Ballast (0..50g in 5g steps, s in [0.15, 0.95])
  const stepKg = DIY_BOUNDS.ballast.stepKg;
  const rawBallast =
    unlocks.ballast && Number.isFinite(merged.ballastMassKg)
      ? clampLocal(merged.ballastMassKg, DIY_BOUNDS.ballast.minKg, DIY_BOUNDS.ballast.maxKg)
      : 0;
  const ballastMassKg = Math.round(rawBallast / stepKg) * stepKg;
  const ballastS =
    unlocks.ballast && Number.isFinite(merged.ballastS)
      ? Math.round(
          clampLocal(merged.ballastS, DIY_BOUNDS.ballast.minS, DIY_BOUNDS.ballast.maxS) * 100
        ) / 100
      : DEFAULT_DIY_CONFIG.ballastS;

  // Tape wraps (0/1/2) & waterproof seal
  const tapeWraps = (
    unlocks.tape && (merged.tapeWraps === 1 || merged.tapeWraps === 2)
      ? merged.tapeWraps
      : 0
  ) as 0 | 1 | 2;
  const waterproofTape = unlocks.waterproof ? Boolean(merged.waterproofTape) : false;

  // Nozzle bore drilling (HWM >= 25m)
  let nozzleBoreMm: number | null = null;
  if (
    unlocks.nozzleBore &&
    merged.nozzleBoreMm !== null &&
    merged.nozzleBoreMm !== undefined &&
    Number.isFinite(merged.nozzleBoreMm)
  ) {
    const minMm = nozzle?.boreMinMm ?? DIY_BOUNDS.nozzleBore.minMm;
    const maxMm = nozzle?.boreMaxMm ?? DIY_BOUNDS.nozzleBore.maxMm;
    const clamped = clampLocal(merged.nozzleBoreMm, minMm, maxMm);
    const validOptions = DIY_BOUNDS.nozzleBore.optionsMm.filter(
      (mm) => mm >= minMm && mm <= maxMm
    );
    nozzleBoreMm =
      validOptions.length > 0 ? snapNearest(clamped, validOptions) : clamped;
  }

  // Propellants (HWM >= 25m)
  const propCandidate = merged.propellantId as PropellantId;
  const propellantId: PropellantId =
    unlocks.propellant && PROPELLANTS_BY_ID[propCandidate]
      ? propCandidate
      : DEFAULT_PROPELLANT_ID;

  // Fin trim / scale / incidence & launch rail (HWM >= 60m)
  const finScale =
    unlocks.finTrim && Number.isFinite(merged.finScale)
      ? snapNearest(
          clampLocal(merged.finScale, DIY_BOUNDS.fin.minScale, DIY_BOUNDS.fin.maxScale),
          DIY_BOUNDS.fin.scaleOptions
        )
      : 1.0;
  const wingIncDeg =
    unlocks.finTrim && Number.isFinite(merged.wingIncDeg)
      ? Math.round(
          clampLocal(
            merged.wingIncDeg,
            DIY_BOUNDS.fin.wingIncMinDeg,
            DIY_BOUNDS.fin.wingIncMaxDeg
          ) * 10
        ) / 10
      : 0;
  const trimDeg =
    unlocks.finTrim && Number.isFinite(merged.trimDeg)
      ? Math.round(
          clampLocal(merged.trimDeg, DIY_BOUNDS.fin.trimMinDeg, DIY_BOUNDS.fin.trimMaxDeg) *
            10
        ) / 10
      : 0;
  const launchRailLengthM =
    unlocks.launchRail && Number.isFinite(merged.launchRailLengthM)
      ? snapNearest(
          clampLocal(
            merged.launchRailLengthM,
            DIY_BOUNDS.launchRail.minM,
            DIY_BOUNDS.launchRail.maxM
          ),
          DIY_BOUNDS.launchRail.optionsM
        )
      : DIY_BOUNDS.launchRail.defaultM;

  return {
    ballastMassKg,
    ballastS,
    finScale,
    wingIncDeg,
    trimDeg,
    nozzleBoreMm,
    tapeWraps,
    waterproofTape,
    propellantId,
    launchRailLengthM,
  };
}
