export interface URLQAConfig {
  readonly qaEnabled: boolean;
  readonly seed: number;
  readonly windOverride: number | null;
  readonly unlockAll: boolean;
}

export function parseURLQAConfig(search: string, isDev = false): URLQAConfig {
  const params = new URLSearchParams(search);
  const qaParam = params.get('qa');
  const qaEnabled = isDev || qaParam === '1' || qaParam === 'true';

  const rawSeed = params.get('seed');
  const parsedSeed = rawSeed !== null && rawSeed !== '' ? Number(rawSeed) : NaN;
  const seed = Number.isFinite(parsedSeed) ? Math.floor(parsedSeed) : 12345;

  const rawWind = params.get('wind');
  const parsedWind = rawWind !== null && rawWind !== '' ? Number(rawWind) : NaN;
  const windOverride = Number.isFinite(parsedWind) ? parsedWind : null;

  const unlockParam = params.get('unlockAll');
  const unlockAll = unlockParam === '1' || unlockParam === 'true';

  return {
    qaEnabled,
    seed,
    windOverride,
    unlockAll,
  };
}
