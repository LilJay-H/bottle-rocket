import rawConstants from './constants.json';

type RawConstants = typeof rawConstants;

export type PhysicsConstants = Readonly<
  RawConstants & {
    readonly FIXED_DT: number;
  }
>;

function validateConstants(raw: RawConstants): PhysicsConstants {
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`Invalid physics constant "${key}": expected finite number`);
    }
  }
  if (raw.THERMAL_LANDING_RESERVE <= raw.SETTLE_MAX_GROUND_TIME ||
      raw.THERMAL_LANDING_RESERVE >= raw.THERMAL_HARD_MAX_FLIGHT_TIME) {
    throw new Error('Invalid thermal landing reserve');
  }
  if (raw.PHYSICS_HZ <= 0) {
    throw new Error('Invalid PHYSICS_HZ: must be > 0');
  }
  if (raw.MAX_SUB_STEPS < 1) {
    throw new Error('Invalid MAX_SUB_STEPS: must be >= 1');
  }
  if (raw.MIN_ANGLE_DEG >= raw.MAX_ANGLE_DEG) {
    throw new Error('Invalid angle bounds in constants.json');
  }
  if (raw.MIN_FILL_RATIO < 0 || raw.MAX_FILL_RATIO > 1) {
    throw new Error('Invalid fill ratio bounds in constants.json');
  }
  if (raw.A_NOZ_REF <= 0 || raw.R_AIR <= 0) {
    throw new Error('Invalid A_NOZ_REF or R_AIR in constants.json');
  }
  if (raw.AIR_TAIL_TAU_MIN <= 0 || raw.AIR_TAIL_TAU_MIN >= raw.AIR_TAIL_TAU_MAX) {
    throw new Error('Invalid AIR_TAIL_TAU bounds in constants.json');
  }
  if (raw.THERMAL_HARD_MAX_FLIGHT_TIME < raw.HARD_MAX_FLIGHT_TIME) {
    throw new Error('THERMAL_HARD_MAX_FLIGHT_TIME must be >= HARD_MAX_FLIGHT_TIME');
  }
  return Object.freeze({
    ...raw,
    FIXED_DT: 1 / raw.PHYSICS_HZ,
  });
}

/**
 * Physical and simulation constants — loaded & validated from src/catalog/constants.json.
 */
export const PHYSICS_CONSTANTS: PhysicsConstants = validateConstants(rawConstants);
