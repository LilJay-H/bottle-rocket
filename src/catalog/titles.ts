import rawTitles from './titles.json';

export interface TitleSpec {
  readonly id: string;
  readonly priority: number;
  readonly title: string;
  readonly subsidy: number;
  readonly diagnosis: string;
  readonly isFailure: boolean;
}

export interface DistanceTierTitle {
  readonly id: string;
  readonly minDistance: number;
  readonly title: string;
  readonly diagnosis: string;
}

const REQUIRED_FAILURE_KEYS = [
  'burst',
  'bottle_split',
  'reverse_record',
  'fin_snap',
  'dry_fart',
  'wet_shotput',
  'sky_gyro',
] as const;

function validateFailureTitles(
  raw: typeof rawTitles.failureTitles
): Readonly<Record<string, TitleSpec>> {
  const result: Record<string, TitleSpec> = {};
  for (const key of REQUIRED_FAILURE_KEYS) {
    const spec = raw[key];
    if (!spec) {
      throw new Error(`Missing failure title key "${key}" in titles.json`);
    }
    if (
      typeof spec.title !== 'string' ||
      typeof spec.diagnosis !== 'string' ||
      !Number.isFinite(spec.subsidy) ||
      spec.subsidy < 0
    ) {
      throw new Error(`Invalid failure title spec "${key}" in titles.json`);
    }
    result[key] = Object.freeze({ ...spec });
  }
  return Object.freeze(result);
}

function validateDistanceTiers(
  raw: typeof rawTitles.distanceTierTitles
): readonly DistanceTierTitle[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('distanceTierTitles in titles.json must be non-empty');
  }
  let prevMin = Infinity;
  const validated = raw.map((tier) => {
    if (!Number.isFinite(tier.minDistance) || tier.minDistance >= prevMin) {
      throw new Error(
        `distanceTierTitles must be strictly descending by minDistance (${tier.id})`
      );
    }
    prevMin = tier.minDistance;
    return Object.freeze({ ...tier });
  });
  if (validated[validated.length - 1].minDistance !== 0) {
    throw new Error('Lowest distance tier in titles.json must have minDistance = 0');
  }
  return Object.freeze(validated);
}

export const FAILURE_TITLES: Readonly<Record<string, TitleSpec>> =
  validateFailureTitles(rawTitles.failureTitles);

export const DISTANCE_TIER_TITLES: readonly DistanceTierTitle[] =
  validateDistanceTiers(rawTitles.distanceTierTitles);
