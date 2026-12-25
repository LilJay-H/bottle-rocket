import type { DiyConfig } from '../types/contracts';
import rawDiyBounds from './diy_bounds.json';

export interface DiyBoundsConfig {
  readonly ballast: Readonly<typeof rawDiyBounds.ballast>;
  readonly tape: Readonly<
    Omit<typeof rawDiyBounds.tape, 'wrapLevels' | 'pSafeBonusBar'> & {
      readonly wrapLevels: readonly number[];
      readonly pSafeBonusBar: readonly number[];
    }
  >;
  readonly nozzleBore: Readonly<
    Omit<typeof rawDiyBounds.nozzleBore, 'optionsMm'> & {
      readonly optionsMm: readonly number[];
    }
  >;
  readonly propellant: Readonly<typeof rawDiyBounds.propellant>;
  readonly fin: Readonly<
    Omit<typeof rawDiyBounds.fin, 'scaleOptions'> & {
      readonly scaleOptions: readonly number[];
    }
  >;
  readonly launchRail: Readonly<
    Omit<typeof rawDiyBounds.launchRail, 'optionsM'> & {
      readonly optionsM: readonly number[];
    }
  >;
}

function validateDiyBounds(raw: typeof rawDiyBounds): DiyBoundsConfig {
  if (raw.ballast.minKg < 0 || raw.ballast.maxKg <= raw.ballast.minKg) {
    throw new Error('Invalid ballast mass bounds in diy_bounds.json');
  }
  if (raw.ballast.minS < 0 || raw.ballast.maxS > 1 || raw.ballast.minS >= raw.ballast.maxS) {
    throw new Error('Invalid ballast S bounds in diy_bounds.json');
  }
  if (raw.tape.wrapLevels.length !== raw.tape.pSafeBonusBar.length) {
    throw new Error('tape.wrapLevels and tape.pSafeBonusBar length mismatch in diy_bounds.json');
  }
  if (raw.nozzleBore.optionsMm.length === 0 || raw.nozzleBore.minMm > raw.nozzleBore.maxMm) {
    throw new Error('Invalid nozzleBore bounds in diy_bounds.json');
  }
  if (raw.fin.minScale <= 0 || raw.fin.minScale >= raw.fin.maxScale) {
    throw new Error('Invalid fin scale bounds in diy_bounds.json');
  }
  if (raw.fin.trimMinDeg >= raw.fin.trimMaxDeg) {
    throw new Error('Invalid fin trim bounds in diy_bounds.json');
  }
  if (raw.launchRail.minM <= 0 || raw.launchRail.minM > raw.launchRail.maxM) {
    throw new Error('Invalid launchRail bounds in diy_bounds.json');
  }
  return Object.freeze({
    ballast: Object.freeze({ ...raw.ballast }),
    tape: Object.freeze({
      ...raw.tape,
      wrapLevels: Object.freeze([...raw.tape.wrapLevels]),
      pSafeBonusBar: Object.freeze([...raw.tape.pSafeBonusBar]),
    }),
    nozzleBore: Object.freeze({
      ...raw.nozzleBore,
      optionsMm: Object.freeze([...raw.nozzleBore.optionsMm]),
    }),
    propellant: Object.freeze({ ...raw.propellant }),
    fin: Object.freeze({
      ...raw.fin,
      scaleOptions: Object.freeze([...raw.fin.scaleOptions]),
    }),
    launchRail: Object.freeze({
      ...raw.launchRail,
      optionsM: Object.freeze([...raw.launchRail.optionsM]),
    }),
  });
}

export const DIY_BOUNDS: DiyBoundsConfig = validateDiyBounds(rawDiyBounds);

export const DEFAULT_DIY_CONFIG: Readonly<DiyConfig> = Object.freeze({
  ballastMassKg: DIY_BOUNDS.ballast.defaultMassKg,
  ballastS: DIY_BOUNDS.ballast.defaultS,
  finScale: 1.0,
  wingIncDeg: 0,
  trimDeg: 0,
  nozzleBoreMm: null,
  tapeWraps: 0,
  waterproofTape: false,
  propellantId: 'prop_water',
  launchRailLengthM: DIY_BOUNDS.launchRail.defaultM,
});
