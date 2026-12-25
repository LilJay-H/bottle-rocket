import { PHYSICS_CONSTANTS, WEATHER_PRESETS } from '../catalog';
import type { AirFieldSample, WeatherProfile } from '../types/contracts';

const C = PHYSICS_CONSTANTS;
const GOLDEN_RATIO = WEATHER_PRESETS.gustGoldenRatio;
const THERMAL_ACTIVE_THRESHOLD_MS = 0.4;

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (x <= edge0) return 0;
  if (x >= edge1) return 1;
  const u = (x - edge0) / (edge1 - edge0);
  return u * u * (3 - 2 * u);
}

export function createAirFieldSample(): AirFieldSample {
  return {
    wx: 0,
    wy: 0,
    inThermal: false,
    thermalUpdraftMs: 0,
  };
}

/**
 * Zero-GC spatial-temporal air field sampler.
 * Evaluates:
 * 1) Power-law vertical wind shear w_x(y) + deterministic low-frequency quasi-periodic gusts.
 * 2) Thermal updraft columns w_y(x, y, t) with ground rise smoothstep(3, 12, y)
 *    and upper inversion cap lid (preventing perpetual climbing).
 * Writes directly into `out` and returns `out`.
 */
export function sampleAirField(
  env: WeatherProfile,
  x: number,
  y: number,
  t: number,
  out: AirFieldSample
): AirFieldSample {
  // Fast zero-wind path for standard_calm
  if (
    env.windGroundMs === 0 &&
    env.windUpperMs === 0 &&
    env.gustAmpMs === 0 &&
    env.thermals.length === 0
  ) {
    out.wx = 0;
    out.wy = 0;
    out.inThermal = false;
    out.thermalUpdraftMs = 0;
    return out;
  }

  // 1. Power-law wind shear profile w_x(y)
  let shearFrac: number;
  if (y <= 0) {
    shearFrac = 0;
  } else if (y >= env.shearRefHeightM) {
    shearFrac = 1;
  } else {
    shearFrac = Math.pow(y / env.shearRefHeightM, env.shearExponent);
  }
  let wx = env.windGroundMs + (env.windUpperMs - env.windGroundMs) * shearFrac;

  // 2. Deterministic low-frequency quasi-periodic gusts (two incommensurate sinusoids)
  if (env.gustAmpMs > 0) {
    const heightScale = y <= -2 ? 0 : y >= 8 ? 1 : (y + 2) * 0.1;
    const omega1 = env.gustOmega1;
    const omega2 = omega1 * GOLDEN_RATIO;
    wx +=
      env.gustAmpMs *
      heightScale *
      (0.65 * Math.sin(omega1 * t + env.gustPhi1) +
        0.35 * Math.sin(omega2 * t + env.gustPhi2));
  }

  // 3. Thermal updraft columns w_y(x, y, t)
  let wy = 0;
  const thermals = env.thermals;
  if (thermals.length > 0 && y > C.THERMAL_BOT_START_M) {
    const sBot = smoothstep(C.THERMAL_BOT_START_M, C.THERMAL_BOT_END_M, y);
    for (let i = 0; i < thermals.length; i++) {
      const th = thermals[i];
      if (y >= th.yCapM || th.strengthMs <= 0 || th.sigmaM <= 0) continue;

      const dx = x - th.xCenterM;
      // Beyond 4.5 sigma, exp(-10.125) < 4e-5 -> negligible
      if (dx > th.sigmaM * 4.5 || dx < -th.sigmaM * 4.5) continue;

      const invTwoSigma2 = 1 / (2 * th.sigmaM * th.sigmaM);
      const horiz = Math.exp(-(dx * dx) * invTwoSigma2);
      const sTop = 1 - smoothstep(th.yCapM - C.THERMAL_TOP_FADE_M, th.yCapM, y);
      const pulse = 1 + 0.12 * Math.sin(th.freqRadS * t + th.phaseRad);
      wy += th.strengthMs * horiz * sBot * sTop * pulse;
    }
  }

  out.wx = wx;
  out.wy = wy;
  out.thermalUpdraftMs = wy;
  out.inThermal = wy >= THERMAL_ACTIVE_THRESHOLD_MS;
  return out;
}
