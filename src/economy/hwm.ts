import { PHYSICS_CONSTANTS } from '../catalog';

const C = PHYSICS_CONSTANTS;

/**
 * Piecewise linear monotonic HWM integral F(d) per GDD v1.5 §1.1:
 * - 0 .. 60m   : $0.80 / m  (full $48)
 * - 60 .. 220m : $0.65 / m  (full $104)
 * - 220m+      : $0.50 / m  (220..550m = $165; 0..550m total = $317)
 */
export function computeHwmIntegral(distanceM: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return 0;

  const t1Max = C.HWM_TIER1_MAX_M;
  const t2Max = C.HWM_TIER2_MAX_M;

  const seg1 = Math.min(distanceM, t1Max) * C.HWM_TIER1_RATE;
  const seg2 =
    distanceM > t1Max
      ? (Math.min(distanceM, t2Max) - t1Max) * C.HWM_TIER2_RATE
      : 0;
  const seg3 =
    distanceM > t2Max ? (distanceM - t2Max) * C.HWM_TIER3_RATE : 0;

  return seg1 + seg2 + seg3;
}

/**
 * Anti-toothpaste integer differential HWM reward:
 * floor(F(newHWM)) - floor(F(prevHWM)).
 * Guarantees total HWM earnings from 0 -> D are path-independent regardless of step count.
 */
export function computeHwmReward(prevHwmM: number, newHwmM: number): number {
  const prev = Number.isFinite(prevHwmM) ? Math.max(0, prevHwmM) : 0;
  const next = Number.isFinite(newHwmM) ? Math.max(0, newHwmM) : 0;
  if (next <= prev) return 0;

  const prevFloor = Math.floor(computeHwmIntegral(prev) + 1e-9);
  const nextFloor = Math.floor(computeHwmIntegral(next) + 1e-9);
  return Math.max(0, nextFloor - prevFloor);
}
