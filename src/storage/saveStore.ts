import {
  ALL_PARTS,
  DEFAULT_DIY_CONFIG,
  DEFAULT_LOADOUT,
  DISCOVERIES_BY_ID,
  FREE_PART_IDS,
  MILESTONES,
  PARTS_BY_ID,
  PHYSICS_CONSTANTS,
  resolveLoadout,
} from '../catalog';
import { bakeRocketSpec, sanitizeDiyForPlayer } from '../diy';
import { clamp, sanitizeLaunchParams } from '../physics';
import type {
  DiyConfig,
  LaunchParams,
  Loadout,
  NotebookEntry,
  PinnedExperiment,
  SaveDataV2,
  TrajectoryPoint,
  WaterBucket,
  WeatherKind,
} from '../types/contracts';

const C = PHYSICS_CONSTANTS;

export const SAVE_STORAGE_KEY_V1 = 'bottle_rocket_save_v1';
export const SAVE_STORAGE_KEY = 'bottle_rocket_save_v2';
export const SAVE_SCHEMA_VERSION = 2;

export type SaveData = SaveDataV2;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const VALID_WEATHER_KINDS = new Set<WeatherKind>([
  'standard_calm',
  'clear_hot',
  'cloudy_shear',
  'drizzle',
]);

const VALID_WATER_BUCKETS = new Set<WaterBucket>(['low', 'mid', 'high']);

export function createDefaultSave(unlockAll = false, weatherSeed = 12345): SaveDataV2 {
  const unlockedIds = unlockAll
    ? ALL_PARTS.map((p) => p.id)
    : [...FREE_PART_IDS];

  return {
    schemaVersion: 2,
    money: unlockAll ? 9999 : C.INITIAL_MONEY,
    bestDistance: 0,
    unlockedIds,
    equipped: { ...DEFAULT_LOADOUT },
    reachedMilestones: [],
    launchCount: 0,
    validFlightCount: 0,
    windIntroduced: false,
    currentWindSpeed: 0,
    lastLaunchParams: {
      angleDeg: 45,
      fillRatio: 0.35,
      targetPressureBar: 3.5,
    },
    ghostTrail: [],
    diyConfig: { ...DEFAULT_DIY_CONFIG },
    claimedDiscoveries: [],
    weatherSeed,
    weatherWindowIndex: 0,
    weatherValidFlightsInWindow: 0,
    pinnedExperiment: null,
    waterBuckets: [],
    recentNotebook: [],
  };
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeTrail(rawTrail: unknown): TrajectoryPoint[] {
  const out: TrajectoryPoint[] = [];
  if (!Array.isArray(rawTrail)) return out;
  for (const pt of rawTrail.slice(0, 400)) {
    if (
      pt &&
      typeof pt.x === 'number' &&
      typeof pt.y === 'number' &&
      typeof pt.theta === 'number' &&
      typeof pt.t === 'number' &&
      Number.isFinite(pt.x) &&
      Number.isFinite(pt.y) &&
      Number.isFinite(pt.theta) &&
      Number.isFinite(pt.t)
    ) {
      out.push({ x: pt.x, y: pt.y, theta: pt.theta, t: pt.t });
    }
  }
  return out;
}

function sanitizeLoadout(raw: unknown, unlockedSet: Set<string>): Loadout {
  const rawEquipped = (raw ?? {}) as Partial<Loadout>;
  const pickSlot = (
    slot: keyof Loadout,
    candidate: unknown,
    def: string
  ): string => {
    if (
      typeof candidate === 'string' &&
      PARTS_BY_ID[candidate] &&
      PARTS_BY_ID[candidate].slot === slot &&
      unlockedSet.has(candidate)
    ) {
      return candidate;
    }
    return def;
  };
  return {
    bottle: pickSlot('bottle', rawEquipped.bottle, DEFAULT_LOADOUT.bottle),
    nose: pickSlot('nose', rawEquipped.nose, DEFAULT_LOADOUT.nose),
    fins: pickSlot('fins', rawEquipped.fins, DEFAULT_LOADOUT.fins),
    nozzle: pickSlot('nozzle', rawEquipped.nozzle, DEFAULT_LOADOUT.nozzle),
    avionics: pickSlot('avionics', rawEquipped.avionics, DEFAULT_LOADOUT.avionics),
  };
}

function sanitizePinnedExperiment(
  raw: unknown,
  bestDistance: number,
  unlockAll: boolean
): PinnedExperiment | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<PinnedExperiment>;
  if (
    typeof p.id !== 'string' ||
    typeof p.xFinal !== 'number' ||
    !Number.isFinite(p.xFinal) ||
    !p.loadout ||
    !p.launchParams
  ) {
    return null;
  }
  const allPartsSet = new Set(ALL_PARTS.map((part) => part.id));
  const loadout = sanitizeLoadout(p.loadout, allPartsSet);
  const resolved = resolveLoadout(loadout);
  const diy = sanitizeDiyForPlayer(
    p.diy as Partial<DiyConfig> | undefined,
    bestDistance,
    unlockAll,
    resolved.nozzle
  );
  const baked = bakeRocketSpec(resolved, diy);
  const launchParams = sanitizeLaunchParams(
    loadout,
    {
      angleDeg: Number.isFinite(p.launchParams.angleDeg) ? p.launchParams.angleDeg : 45,
      fillRatio: Number.isFinite(p.launchParams.fillRatio) ? p.launchParams.fillRatio : 0.35,
      targetPressureBar: Number.isFinite(p.launchParams.targetPressureBar)
        ? p.launchParams.targetPressureBar
        : resolved.bottle.pSafeBar,
    },
    baked.pBurstEffBar
  );
  const weatherKind: WeatherKind =
    typeof p.weatherKind === 'string' && VALID_WEATHER_KINDS.has(p.weatherKind as WeatherKind)
      ? (p.weatherKind as WeatherKind)
      : 'standard_calm';

  return {
    id: p.id,
    label: typeof p.label === 'string' ? p.label : `基准 ${p.xFinal.toFixed(1)}m`,
    loadout,
    diy,
    launchParams,
    weatherKind,
    xFinal: p.xFinal,
    peakQ: typeof p.peakQ === 'number' && Number.isFinite(p.peakQ) ? p.peakQ : undefined,
    finBroken: typeof p.finBroken === 'boolean' ? p.finBroken : undefined,
    trail: sanitizeTrail(p.trail),
  };
}

function sanitizeNotebook(raw: unknown): NotebookEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: NotebookEntry[] = [];
  for (const item of raw.slice(0, 25)) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Partial<NotebookEntry>;
    if (
      typeof e.id === 'string' &&
      typeof e.launchNo === 'number' &&
      typeof e.xFinal === 'number' &&
      Number.isFinite(e.xFinal) &&
      typeof e.title === 'string'
    ) {
      out.push({
        id: e.id,
        launchNo: Math.floor(e.launchNo),
        signature: typeof e.signature === 'string' ? e.signature : '',
        weatherKind:
          typeof e.weatherKind === 'string' &&
          VALID_WEATHER_KINDS.has(e.weatherKind as WeatherKind)
            ? (e.weatherKind as WeatherKind)
            : 'standard_calm',
        propellantId: e.propellantId ?? 'prop_water',
        xFinal: e.xFinal,
        peakAltitude:
          typeof e.peakAltitude === 'number' && Number.isFinite(e.peakAltitude)
            ? e.peakAltitude
            : 0,
        peakQ: typeof e.peakQ === 'number' && Number.isFinite(e.peakQ) ? e.peakQ : 0,
        title: e.title,
        isFailure: Boolean(e.isFailure),
      });
    }
  }
  return out;
}

/**
 * Losslessly migrate a v1 save payload to SaveDataV2.
 */
export function migrateV1ToV2(
  rawV1: Record<string, unknown>,
  unlockAll = false,
  defaultSeed = 12345
): SaveDataV2 {
  const validFlightCount =
    typeof rawV1.validFlightCount === 'number' &&
    Number.isFinite(rawV1.validFlightCount) &&
    rawV1.validFlightCount >= 0
      ? Math.floor(rawV1.validFlightCount)
      : 0;
  const windIntroduced = Boolean(rawV1.windIntroduced);

  const upgraded: Partial<SaveDataV2> = {
    schemaVersion: 2,
    money: rawV1.money as number | undefined,
    bestDistance: rawV1.bestDistance as number | undefined,
    unlockedIds: rawV1.unlockedIds as string[] | undefined,
    equipped: rawV1.equipped as Loadout | undefined,
    reachedMilestones: rawV1.reachedMilestones as string[] | undefined,
    launchCount: rawV1.launchCount as number | undefined,
    validFlightCount,
    windIntroduced,
    currentWindSpeed: rawV1.currentWindSpeed as number | undefined,
    lastLaunchParams: rawV1.lastLaunchParams as LaunchParams | undefined,
    ghostTrail: rawV1.ghostTrail as TrajectoryPoint[] | undefined,
    diyConfig: { ...DEFAULT_DIY_CONFIG },
    claimedDiscoveries: [],
    weatherSeed: defaultSeed,
    weatherWindowIndex:
      typeof rawV1.weatherWindowIndex === 'number' &&
      Number.isFinite(rawV1.weatherWindowIndex) &&
      rawV1.weatherWindowIndex >= 0
        ? Math.floor(rawV1.weatherWindowIndex)
        : windIntroduced
          ? Math.max(1, Math.floor(validFlightCount / C.WEATHER_WINDOW_FLIGHTS) + 1)
          : 0,
    weatherValidFlightsInWindow:
      typeof rawV1.weatherValidFlightsInWindow === 'number' &&
      Number.isFinite(rawV1.weatherValidFlightsInWindow) &&
      rawV1.weatherValidFlightsInWindow >= 0
        ? Math.floor(rawV1.weatherValidFlightsInWindow) % C.WEATHER_WINDOW_FLIGHTS
        : validFlightCount % C.WEATHER_WINDOW_FLIGHTS,
    pinnedExperiment: null,
    waterBuckets: [],
    recentNotebook: [],
  };

  return sanitizeSaveData(upgraded, unlockAll, defaultSeed);
}

export function sanitizeSaveData(
  raw: unknown,
  unlockAll = false,
  defaultSeed = 12345
): SaveDataV2 {
  const fallback = createDefaultSave(unlockAll, defaultSeed);
  if (!raw || typeof raw !== 'object') return fallback;

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion === 1) {
    return migrateV1ToV2(obj, unlockAll, defaultSeed);
  }
  if (obj.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return fallback;
  }

  const data = obj as Partial<SaveDataV2>;

  const unlockedSet = new Set<string>(FREE_PART_IDS);
  if (Array.isArray(data.unlockedIds)) {
    for (const id of data.unlockedIds) {
      if (typeof id === 'string' && PARTS_BY_ID[id]) {
        unlockedSet.add(id);
      }
    }
  }
  if (unlockAll) {
    for (const part of ALL_PARTS) {
      unlockedSet.add(part.id);
    }
  }

  const equipped = sanitizeLoadout(data.equipped, unlockedSet);

  const validMilestoneIds = new Set(MILESTONES.map((m) => m.id));
  const reachedMilestones = Array.isArray(data.reachedMilestones)
    ? Array.from(
        new Set(
          data.reachedMilestones.filter(
            (id): id is string => typeof id === 'string' && validMilestoneIds.has(id)
          )
        )
      )
    : [];

  const bestDistance =
    typeof data.bestDistance === 'number' &&
    Number.isFinite(data.bestDistance) &&
    data.bestDistance >= 0
      ? data.bestDistance
      : 0;

  const resolved = resolveLoadout(equipped);
  const diyConfig = sanitizeDiyForPlayer(
    data.diyConfig,
    bestDistance,
    unlockAll,
    resolved.nozzle
  );
  const baked = bakeRocketSpec(resolved, diyConfig);

  const rawParams = (data.lastLaunchParams ?? {}) as Partial<LaunchParams>;
  const lastLaunchParams = sanitizeLaunchParams(
    equipped,
    {
      angleDeg:
        typeof rawParams.angleDeg === 'number' && Number.isFinite(rawParams.angleDeg)
          ? rawParams.angleDeg
          : 45,
      fillRatio:
        typeof rawParams.fillRatio === 'number' && Number.isFinite(rawParams.fillRatio)
          ? rawParams.fillRatio
          : 0.35,
      targetPressureBar:
        typeof rawParams.targetPressureBar === 'number' &&
        Number.isFinite(rawParams.targetPressureBar)
          ? rawParams.targetPressureBar
          : resolved.bottle.pSafeBar,
    },
    baked.pBurstEffBar
  );

  const claimedDiscoveries = Array.isArray(data.claimedDiscoveries)
    ? Array.from(
        new Set(
          data.claimedDiscoveries.filter(
            (id): id is string => typeof id === 'string' && Boolean(DISCOVERIES_BY_ID[id])
          )
        )
      )
    : [];

  const waterBuckets: WaterBucket[] = Array.isArray(data.waterBuckets)
    ? Array.from(
        new Set(
          data.waterBuckets.filter((b): b is WaterBucket =>
            VALID_WATER_BUCKETS.has(b as WaterBucket)
          )
        )
      )
    : [];

  const launchCount =
    typeof data.launchCount === 'number' &&
    Number.isFinite(data.launchCount) &&
    data.launchCount >= 0
      ? Math.floor(data.launchCount)
      : 0;

  const validFlightCount =
    typeof data.validFlightCount === 'number' &&
    Number.isFinite(data.validFlightCount) &&
    data.validFlightCount >= 0
      ? Math.floor(data.validFlightCount)
      : 0;

  const windIntroduced = Boolean(data.windIntroduced);

  return {
    schemaVersion: 2,
    money:
      typeof data.money === 'number' && Number.isFinite(data.money) && data.money >= 0
        ? Math.floor(data.money)
        : fallback.money,
    bestDistance,
    unlockedIds: Array.from(unlockedSet),
    equipped,
    reachedMilestones,
    launchCount,
    validFlightCount,
    windIntroduced,
    currentWindSpeed:
      typeof data.currentWindSpeed === 'number' &&
      Number.isFinite(data.currentWindSpeed)
        ? clamp(data.currentWindSpeed, C.WIND_MIN, C.WIND_MAX)
        : 0,
    lastLaunchParams,
    ghostTrail: sanitizeTrail(data.ghostTrail),
    diyConfig,
    claimedDiscoveries,
    weatherSeed:
      typeof data.weatherSeed === 'number' && Number.isFinite(data.weatherSeed)
        ? Math.floor(data.weatherSeed)
        : defaultSeed,
    weatherWindowIndex:
      typeof data.weatherWindowIndex === 'number' &&
      Number.isFinite(data.weatherWindowIndex) &&
      data.weatherWindowIndex >= 0
        ? Math.floor(data.weatherWindowIndex)
        : windIntroduced
          ? 1
          : 0,
    weatherValidFlightsInWindow:
      typeof data.weatherValidFlightsInWindow === 'number' &&
      Number.isFinite(data.weatherValidFlightsInWindow) &&
      data.weatherValidFlightsInWindow >= 0
        ? Math.floor(data.weatherValidFlightsInWindow) % C.WEATHER_WINDOW_FLIGHTS
        : 0,
    pinnedExperiment: sanitizePinnedExperiment(
      data.pinnedExperiment,
      bestDistance,
      unlockAll
    ),
    waterBuckets,
    recentNotebook: sanitizeNotebook(data.recentNotebook),
  };
}

export class SaveStore {
  private readonly storage: StorageLike | null;
  private readonly key: string;

  constructor(storage?: StorageLike | null, key = SAVE_STORAGE_KEY) {
    this.storage = storage === undefined ? getDefaultStorage() : storage;
    this.key = key;
  }

  load(unlockAll = false, defaultSeed = 12345): SaveDataV2 {
    if (!this.storage) return createDefaultSave(unlockAll, defaultSeed);
    try {
      const rawV2 = this.storage.getItem(this.key);
      if (rawV2) {
        return sanitizeSaveData(JSON.parse(rawV2), unlockAll, defaultSeed);
      }
      // Seamless automatic migration from legacy v1 key
      if (this.key === SAVE_STORAGE_KEY) {
        const rawV1 = this.storage.getItem(SAVE_STORAGE_KEY_V1);
        if (rawV1) {
          const migrated = sanitizeSaveData(JSON.parse(rawV1), unlockAll, defaultSeed);
          this.save(migrated);
          return migrated;
        }
      }
      return createDefaultSave(unlockAll, defaultSeed);
    } catch {
      return createDefaultSave(unlockAll, defaultSeed);
    }
  }

  save(data: SaveDataV2): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.key, JSON.stringify(data));
    } catch {
      // Ignore quota / private browsing errors gracefully
    }
  }

  clear(): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(this.key);
      if (this.key === SAVE_STORAGE_KEY) {
        this.storage.removeItem(SAVE_STORAGE_KEY_V1);
      }
    } catch {
      // Ignore
    }
  }
}
