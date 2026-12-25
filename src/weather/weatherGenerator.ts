import gameplay from '../catalog/gameplay.json';
import { PHYSICS_CONSTANTS, WEATHER_PRESETS } from '../catalog';
import type { DynamicWeatherKind } from '../catalog';
import { RNG_DOMAIN_WEATHER, createRng, deriveStreamSeed } from '../physics/rng';
import type {
  ThermalColumnDef,
  WeatherKind,
  WeatherProfile,
} from '../types/contracts';

const C = PHYSICS_CONSTANTS;
const WP = WEATHER_PRESETS;
const TWO_PI = Math.PI * 2;

export interface WeatherProfileOverride extends Partial<WeatherProfile> {
  readonly preset?: WeatherKind;
}

export interface WeatherValidFlightCheck {
  readonly burstOccurred: boolean;
  readonly fillRatio: number;
  readonly flightTime: number;
  readonly xFinal: number;
}

function clampLocal(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Ideal gas dry air density rho_air = P_amb / (R_air * (T_C + 273.15)).
 * At standard atmosphere (15°C, 1013.25 hPa), returns exact C.RHO_AIR (1.225) for bit-exact M1 parity.
 */
export function computeAirDensity(tempC: number, pAmbHpa: number): number {
  if (
    Math.abs(tempC - C.STANDARD_TEMP_C) < 1e-9 &&
    Math.abs(pAmbHpa - C.STANDARD_P_AMB_HPA) < 1e-9
  ) {
    return C.RHO_AIR;
  }
  const pAmbPa = pAmbHpa * 100;
  const tempK = Math.max(200, tempC + 273.15);
  return pAmbPa / (C.R_AIR * tempK);
}

/**
 * High-temperature thermal pressure creep / PET softening shift on effective safe pressure.
 * Negative value means red-zone moves left (e.g. -0.30 to -0.35 bar in clear_hot weather).
 */
export function computeThermalPressureDeltaBar(tempC: number): number {
  if (tempC <= C.THERMAL_TEMP_THRESHOLD_C) return 0;
  const frac = (tempC - C.THERMAL_TEMP_THRESHOLD_C) / C.THERMAL_TEMP_SPAN_C;
  const mag = Math.min(C.THERMAL_TEMP_MAX_DELTA_BAR, frac * C.THERMAL_TEMP_MAX_DELTA_BAR);
  return -Math.round(mag * 1000) / 1000;
}

/**
 * Returns the canonical M1-equivalent calm standard atmosphere profile.
 */
export function createStandardCalmWeather(windowIndex = 0): WeatherProfile {
  const sc = WP.standardCalm;
  return Object.freeze({
    windowIndex,
    kind: 'standard_calm',
    label: sc.label,
    windGroundMs: sc.windGroundMs,
    windUpperMs: sc.windUpperMs,
    shearRefHeightM: WP.shearRefHeightM,
    shearExponent: WP.shearExponent,
    gustAmpMs: sc.gustAmpMs,
    gustOmega1: 0.7,
    gustPhi1: 0,
    gustPhi2: 0,
    tempC: sc.tempC,
    pAmbHpa: sc.pAmbHpa,
    pAmbPa: sc.pAmbHpa * 100,
    rhoAir: C.RHO_AIR,
    pSafeDeltaBar: 0,
    pSafeMult: sc.pSafeMult,
    padWetnessInit: sc.padWetnessInit,
    rainRatePerSec: sc.rainRatePerSec,
    thermals: Object.freeze([]),
  });
}

/**
 * Anti-SL valid experiment criterion (GDD v1.5 §2.2):
 * Must not burst, fillRatio >= 0.10, and (flightTime >= 1.5s || |xFinal| >= 15m).
 */
export function isValidWeatherExperiment(flight: WeatherValidFlightCheck): boolean {
  if (flight.burstOccurred) return false;
  if (!Number.isFinite(flight.fillRatio) || flight.fillRatio < C.WEATHER_VALID_MIN_FILL) {
    return false;
  }
  const timeOk =
    Number.isFinite(flight.flightTime) && flight.flightTime >= C.WEATHER_VALID_MIN_TIME;
  const distOk =
    Number.isFinite(flight.xFinal) && Math.abs(flight.xFinal) >= C.WEATHER_VALID_MIN_DIST;
  return timeOk || distOk;
}

function pickPhaseKind(roll: number, hwmM: number): DynamicWeatherKind {
  const clearW = WP.phases.clear_hot.weight;
  const cloudyW = WP.phases.cloudy_shear.weight;
  const drizzleUnlocked = hwmM >= WP.phases.drizzle.unlockHwmM;
  const drizzleW = drizzleUnlocked ? WP.phases.drizzle.weight : 0;

  const totalW = clearW + cloudyW + drizzleW;
  const scaled = roll * totalW;
  if (scaled < clearW) return 'clear_hot';
  if (scaled < clearW + cloudyW) return 'cloudy_shear';
  return 'drizzle';
}

function finalizeWithOverrides(
  base: WeatherProfile,
  override?: WeatherProfileOverride
): WeatherProfile {
  if (!override) return base;

  const tempC = override.tempC ?? base.tempC;
  const pAmbHpa =
    override.pAmbHpa ??
    (override.pAmbPa !== undefined ? override.pAmbPa / 100 : base.pAmbHpa);
  const pAmbPa = override.pAmbPa ?? pAmbHpa * 100;

  const tempOrPressOverridden =
    override.tempC !== undefined ||
    override.pAmbHpa !== undefined ||
    override.pAmbPa !== undefined;

  const rhoAir =
    override.rhoAir ??
    (tempOrPressOverridden ? computeAirDensity(tempC, pAmbHpa) : base.rhoAir);

  const pSafeDeltaBar =
    override.pSafeDeltaBar ??
    (override.tempC !== undefined
      ? computeThermalPressureDeltaBar(tempC)
      : base.pSafeDeltaBar);

  return Object.freeze({
    windowIndex: override.windowIndex ?? base.windowIndex,
    kind: override.kind ?? base.kind,
    label: override.label ?? base.label,
    windGroundMs: override.windGroundMs ?? base.windGroundMs,
    windUpperMs: override.windUpperMs ?? base.windUpperMs,
    shearRefHeightM: override.shearRefHeightM ?? base.shearRefHeightM,
    shearExponent: override.shearExponent ?? base.shearExponent,
    gustAmpMs: override.gustAmpMs ?? base.gustAmpMs,
    gustOmega1: override.gustOmega1 ?? base.gustOmega1,
    gustPhi1: override.gustPhi1 ?? base.gustPhi1,
    gustPhi2: override.gustPhi2 ?? base.gustPhi2,
    tempC,
    pAmbHpa,
    pAmbPa,
    rhoAir,
    pSafeDeltaBar,
    pSafeMult: override.pSafeMult ?? base.pSafeMult,
    padWetnessInit: override.padWetnessInit ?? base.padWetnessInit,
    rainRatePerSec: override.rainRatePerSec ?? base.rainRatePerSec,
    thermals: override.thermals ? Object.freeze([...override.thermals]) : base.thermals,
  });
}

/**
 * Deterministically generate a WeatherProfile for a given (masterSeed, windowIndex, hwmM).
 * - windowIndex === 0 returns standard_calm (first 3 launches newbie protection).
 * - windowIndex >= 1 draws from 3 mutually exclusive phases using isolated weatherRng.
 * - drizzle only unlocks when hwmM >= 60m; otherwise its weight proportionally shifts to clear_hot & cloudy_shear.
 */
export function generateWeatherProfile(
  masterSeed: number,
  windowIndex: number,
  hwmM: number,
  override?: WeatherProfileOverride
): WeatherProfile {
  // Explicit QA scenarios remain reproducible even with gameplay weather disabled.
  if (!gameplay.dynamicEnvironment && !override) return createStandardCalmWeather();
  const requestedKind = override?.kind ?? override?.preset;

  if (windowIndex <= 0 && (!requestedKind || requestedKind === 'standard_calm')) {
    return finalizeWithOverrides(createStandardCalmWeather(0), override);
  }

  if (requestedKind === 'standard_calm') {
    return finalizeWithOverrides(createStandardCalmWeather(windowIndex), override);
  }

  const streamSeed = deriveStreamSeed(masterSeed, RNG_DOMAIN_WEATHER, Math.max(1, windowIndex));
  const rng = createRng(streamSeed);

  const phaseRoll = rng.next();
  const kind: DynamicWeatherKind =
    requestedKind !== undefined
      ? requestedKind
      : pickPhaseKind(phaseRoll, hwmM);

  const preset = WP.phases[kind];

  let windGroundMs = round1(
    rng.range(preset.windGroundRange[0], preset.windGroundRange[1])
  );
  // Ensure noticeable ground wind on the first dynamic weather slot (launch #4)
  if (windowIndex === 1 && Math.abs(windGroundMs) < 0.5) {
    windGroundMs = windGroundMs >= 0 ? 0.8 : -0.8;
  }

  let windUpperMs = round1(
    rng.range(preset.windUpperRange[0], preset.windUpperRange[1])
  );
  const delta = windUpperMs - windGroundMs;
  if (Math.abs(delta) > WP.maxWindDeltaMs) {
    windUpperMs = round1(
      windGroundMs + Math.sign(delta) * WP.maxWindDeltaMs
    );
  }
  windUpperMs = clampLocal(
    windUpperMs,
    preset.windUpperRange[0],
    preset.windUpperRange[1]
  );

  const gustAmpMs =
    Math.round(rng.range(preset.gustAmpRange[0], preset.gustAmpRange[1]) * 100) /
    100;
  const gustOmega1 = rng.range(WP.gustOmega1Range[0], WP.gustOmega1Range[1]);
  const gustPhi1 = rng.range(0, TWO_PI);
  const gustPhi2 = rng.range(0, TWO_PI);

  const tempC = round1(rng.range(preset.tempCRange[0], preset.tempCRange[1]));
  const pAmbHpa = round1(
    rng.range(preset.pAmbHpaRange[0], preset.pAmbHpaRange[1])
  );
  const pAmbPa = pAmbHpa * 100;
  const rhoAir = computeAirDensity(tempC, pAmbHpa);
  const pSafeDeltaBar = computeThermalPressureDeltaBar(tempC);

  const padWetnessInit =
    preset.padWetnessRange[1] > 0
      ? Math.round(
          rng.range(preset.padWetnessRange[0], preset.padWetnessRange[1]) * 100
        ) / 100
      : 0;
  const rainRatePerSec =
    preset.rainRateRange[1] > 0
      ? Math.round(
          rng.range(preset.rainRateRange[0], preset.rainRateRange[1]) * 1000
        ) / 1000
      : 0;

  const thermals: ThermalColumnDef[] = [];
  const minTh = Math.floor(preset.thermalCountRange[0]);
  const maxTh = Math.floor(preset.thermalCountRange[1]);
  const thermalCount =
    maxTh > 0
      ? minTh + Math.floor(rng.next() * (maxTh - minTh + 1))
      : 0;

  for (let i = 0; i < thermalCount; i++) {
    const zone = WP.thermalZones[i % WP.thermalZones.length];
    const xCenterM = round1(rng.range(zone[0], zone[1]));
    const sigmaM = round1(
      rng.range(preset.thermalSigmaRange[0], preset.thermalSigmaRange[1])
    );
    const strengthMs =
      Math.round(
        rng.range(preset.thermalStrengthRange[0], preset.thermalStrengthRange[1]) *
          100
      ) / 100;
    const yCapM = round1(
      rng.range(preset.thermalYCapRange[0], preset.thermalYCapRange[1])
    );
    const phaseRad = rng.range(0, TWO_PI);
    const freqRadS = rng.range(WP.thermalFreqRange[0], WP.thermalFreqRange[1]);

    thermals.push(
      Object.freeze({
        xCenterM,
        sigmaM,
        strengthMs,
        yCapM,
        phaseRad,
        freqRadS,
      })
    );
  }

  const profile: WeatherProfile = Object.freeze({
    windowIndex,
    kind,
    label: preset.label,
    windGroundMs,
    windUpperMs,
    shearRefHeightM: WP.shearRefHeightM,
    shearExponent: WP.shearExponent,
    gustAmpMs,
    gustOmega1,
    gustPhi1,
    gustPhi2,
    tempC,
    pAmbHpa,
    pAmbPa,
    rhoAir,
    pSafeDeltaBar,
    pSafeMult: preset.pSafeMult,
    padWetnessInit,
    rainRatePerSec,
    thermals: Object.freeze(thermals),
  });

  return finalizeWithOverrides(profile, override);
}
