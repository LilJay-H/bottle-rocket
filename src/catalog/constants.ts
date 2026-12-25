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
  return Object.freeze({
    ...raw,
    FIXED_DT: 1 / raw.PHYSICS_HZ,
  });
}

/**
 * Physical and simulation constants — loaded & validated from src/catalog/constants.json.
 */
export const PHYSICS_CONSTANTS: PhysicsConstants = validateConstants(rawConstants);
