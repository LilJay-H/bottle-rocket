import type { WeatherKind } from '../types/contracts';
import rawWeatherPresets from './weather_presets.json';

export type DynamicWeatherKind = Exclude<WeatherKind, 'standard_calm'>;

export interface WeatherPhasePreset {
  readonly kind: DynamicWeatherKind;
  readonly label: string;
  readonly weight: number;
  readonly unlockHwmM: number;
  readonly tempCRange: readonly [number, number];
  readonly pAmbHpaRange: readonly [number, number];
  readonly windGroundRange: readonly [number, number];
  readonly windUpperRange: readonly [number, number];
  readonly gustAmpRange: readonly [number, number];
  readonly pSafeMult: number;
  readonly padWetnessRange: readonly [number, number];
  readonly rainRateRange: readonly [number, number];
  readonly thermalCountRange: readonly [number, number];
  readonly thermalStrengthRange: readonly [number, number];
  readonly thermalSigmaRange: readonly [number, number];
  readonly thermalYCapRange: readonly [number, number];
}

export interface WeatherPresetsConfig {
  readonly shearRefHeightM: number;
  readonly shearExponent: number;
  readonly maxWindDeltaMs: number;
  readonly gustOmega1Range: readonly [number, number];
  readonly gustGoldenRatio: number;
  readonly thermalFreqRange: readonly [number, number];
  readonly thermalZones: readonly (readonly [number, number])[];
  readonly standardCalm: {
    readonly kind: 'standard_calm';
    readonly label: string;
    readonly tempC: number;
    readonly pAmbHpa: number;
    readonly windGroundMs: number;
    readonly windUpperMs: number;
    readonly gustAmpMs: number;
    readonly pSafeMult: number;
    readonly pSafeDeltaBar: number;
    readonly padWetnessInit: number;
    readonly rainRatePerSec: number;
  };
  readonly phases: Readonly<Record<DynamicWeatherKind, WeatherPhasePreset>>;
}

function assertRange(pair: readonly number[], label: string): readonly [number, number] {
  if (
    pair.length !== 2 ||
    !Number.isFinite(pair[0]) ||
    !Number.isFinite(pair[1]) ||
    pair[0] > pair[1]
  ) {
    throw new Error(`Invalid range "${label}" in weather_presets.json`);
  }
  return Object.freeze([pair[0], pair[1]] as const);
}

function loadWeatherPresets(): WeatherPresetsConfig {
  const raw = rawWeatherPresets;
  const phaseKeys: DynamicWeatherKind[] = ['clear_hot', 'cloudy_shear', 'drizzle'];
  let totalWeight = 0;

  const phases = {} as Record<DynamicWeatherKind, WeatherPhasePreset>;
  for (const key of phaseKeys) {
    const p = raw.phases[key];
    if (!p || p.kind !== key) {
      throw new Error(`Missing or mismatched weather phase "${key}"`);
    }
    if (!Number.isFinite(p.weight) || p.weight <= 0) {
      throw new Error(`Invalid weight for weather phase "${key}"`);
    }
    if (!Number.isFinite(p.unlockHwmM) || p.unlockHwmM < 0) {
      throw new Error(`Invalid unlockHwmM for weather phase "${key}"`);
    }
    if (!Number.isFinite(p.pSafeMult) || p.pSafeMult <= 0) {
      throw new Error(`Invalid pSafeMult for weather phase "${key}"`);
    }
    totalWeight += p.weight;

    phases[key] = Object.freeze({
      kind: key,
      label: p.label,
      weight: p.weight,
      unlockHwmM: p.unlockHwmM,
      tempCRange: assertRange(p.tempCRange, `${key}.tempCRange`),
      pAmbHpaRange: assertRange(p.pAmbHpaRange, `${key}.pAmbHpaRange`),
      windGroundRange: assertRange(p.windGroundRange, `${key}.windGroundRange`),
      windUpperRange: assertRange(p.windUpperRange, `${key}.windUpperRange`),
      gustAmpRange: assertRange(p.gustAmpRange, `${key}.gustAmpRange`),
      pSafeMult: p.pSafeMult,
      padWetnessRange: assertRange(p.padWetnessRange, `${key}.padWetnessRange`),
      rainRateRange: assertRange(p.rainRateRange, `${key}.rainRateRange`),
      thermalCountRange: assertRange(p.thermalCountRange, `${key}.thermalCountRange`),
      thermalStrengthRange: assertRange(
        p.thermalStrengthRange,
        `${key}.thermalStrengthRange`
      ),
      thermalSigmaRange: assertRange(p.thermalSigmaRange, `${key}.thermalSigmaRange`),
      thermalYCapRange: assertRange(p.thermalYCapRange, `${key}.thermalYCapRange`),
    });
  }

  if (Math.abs(totalWeight - 1.0) > 1e-6) {
    throw new Error(`Weather phase weights must sum to 1.0, got ${totalWeight}`);
  }

  return Object.freeze({
    shearRefHeightM: raw.shearRefHeightM,
    shearExponent: raw.shearExponent,
    maxWindDeltaMs: raw.maxWindDeltaMs,
    gustOmega1Range: assertRange(raw.gustOmega1Range, 'gustOmega1Range'),
    gustGoldenRatio: raw.gustGoldenRatio,
    thermalFreqRange: assertRange(raw.thermalFreqRange, 'thermalFreqRange'),
    thermalZones: Object.freeze(
      raw.thermalZones.map((z, idx) => assertRange(z, `thermalZones[${idx}]`))
    ),
    standardCalm: Object.freeze({
      ...raw.standardCalm,
      kind: 'standard_calm' as const,
    }),
    phases: Object.freeze(phases),
  });
}

export const WEATHER_PRESETS: WeatherPresetsConfig = loadWeatherPresets();
