import {
  ALL_PARTS,
  DEFAULT_LOADOUT,
  FREE_PART_IDS,
  MILESTONES,
  PARTS_BY_ID,
  PHYSICS_CONSTANTS,
  resolveLoadout,
} from '../catalog';
import { clamp, sanitizeLaunchParams } from '../physics';
import type { LaunchParams, Loadout, TrajectoryPoint } from '../types/contracts';

const C = PHYSICS_CONSTANTS;

export const SAVE_STORAGE_KEY = 'bottle_rocket_save_v1';
export const SAVE_SCHEMA_VERSION = 1;

export interface SaveData {
  schemaVersion: number;
  money: number;
  bestDistance: number;
  unlockedIds: string[];
  equipped: Loadout;
  reachedMilestones: string[];
  launchCount: number;
  validFlightCount: number;
  windIntroduced: boolean;
  currentWindSpeed: number;
  weatherWindowIndex: number;
  weatherValidFlightsInWindow: number;
  lastLaunchParams: LaunchParams;
  ghostTrail: TrajectoryPoint[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function createDefaultSave(unlockAll = false): SaveData {
  const unlockedIds = unlockAll
    ? ALL_PARTS.map((p) => p.id)
    : [...FREE_PART_IDS];

  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    money: unlockAll ? 9999 : C.INITIAL_MONEY,
    bestDistance: 0,
    unlockedIds,
    equipped: { ...DEFAULT_LOADOUT },
    reachedMilestones: [],
    launchCount: 0,
    validFlightCount: 0,
    windIntroduced: false,
    currentWindSpeed: 0,
    weatherWindowIndex: 0,
    weatherValidFlightsInWindow: 0,
    lastLaunchParams: {
      angleDeg: 45,
      fillRatio: 0.35,
      targetPressureBar: 3.5,
    },
    ghostTrail: [],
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

export function sanitizeSaveData(raw: unknown, unlockAll = false): SaveData {
  const fallback = createDefaultSave(unlockAll);
  if (!raw || typeof raw !== 'object') return fallback;

  const data = raw as Partial<SaveData>;
  if (data.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return fallback;
  }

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

  const rawEquipped = (data.equipped ?? {}) as Partial<Loadout>;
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

  const equipped: Loadout = {
    bottle: pickSlot('bottle', rawEquipped.bottle, DEFAULT_LOADOUT.bottle),
    nose: pickSlot('nose', rawEquipped.nose, DEFAULT_LOADOUT.nose),
    fins: pickSlot('fins', rawEquipped.fins, DEFAULT_LOADOUT.fins),
    nozzle: pickSlot('nozzle', rawEquipped.nozzle, DEFAULT_LOADOUT.nozzle),
    avionics: pickSlot('avionics', rawEquipped.avionics, DEFAULT_LOADOUT.avionics),
  };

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

  const resolved = resolveLoadout(equipped);
  const rawParams = (data.lastLaunchParams ?? {}) as Partial<LaunchParams>;
  const lastLaunchParams = sanitizeLaunchParams(equipped, {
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
  });

  const ghostTrail: TrajectoryPoint[] = [];
  if (Array.isArray(data.ghostTrail)) {
    for (const pt of data.ghostTrail.slice(0, 400)) {
      if (
        pt &&
        typeof pt.x === 'number' &&
        typeof pt.y === 'number' &&
        typeof pt.theta === 'number' &&
        typeof pt.t === 'number' &&
        Number.isFinite(pt.x) &&
        Number.isFinite(pt.y)
      ) {
        ghostTrail.push({ x: pt.x, y: pt.y, theta: pt.theta, t: pt.t });
      }
    }
  }

  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    money:
      typeof data.money === 'number' && Number.isFinite(data.money) && data.money >= 0
        ? Math.floor(data.money)
        : fallback.money,
    bestDistance:
      typeof data.bestDistance === 'number' &&
      Number.isFinite(data.bestDistance) &&
      data.bestDistance >= 0
        ? data.bestDistance
        : 0,
    unlockedIds: Array.from(unlockedSet),
    equipped,
    reachedMilestones,
    launchCount:
      typeof data.launchCount === 'number' &&
      Number.isFinite(data.launchCount) &&
      data.launchCount >= 0
        ? Math.floor(data.launchCount)
        : 0,
    validFlightCount:
      typeof data.validFlightCount === 'number' &&
      Number.isFinite(data.validFlightCount) &&
      data.validFlightCount >= 0
        ? Math.floor(data.validFlightCount)
        : 0,
    windIntroduced: Boolean(data.windIntroduced),
    currentWindSpeed:
      typeof data.currentWindSpeed === 'number' &&
      Number.isFinite(data.currentWindSpeed)
        ? clamp(data.currentWindSpeed, C.WIND_MIN, C.WIND_MAX)
        : 0,
    weatherWindowIndex:
      typeof data.weatherWindowIndex === 'number' &&
      Number.isFinite(data.weatherWindowIndex) &&
      data.weatherWindowIndex >= 0
        ? Math.floor(data.weatherWindowIndex)
        : data.windIntroduced
          ? 1
          : 0,
    weatherValidFlightsInWindow:
      typeof data.weatherValidFlightsInWindow === 'number' &&
      Number.isFinite(data.weatherValidFlightsInWindow) &&
      data.weatherValidFlightsInWindow >= 0
        ? Math.floor(data.weatherValidFlightsInWindow) % C.WEATHER_WINDOW_FLIGHTS
        : 0,
    lastLaunchParams,
    ghostTrail,
  };
}

export class SaveStore {
  private readonly storage: StorageLike | null;
  private readonly key: string;

  constructor(storage?: StorageLike | null, key = SAVE_STORAGE_KEY) {
    this.storage = storage === undefined ? getDefaultStorage() : storage;
    this.key = key;
  }

  load(unlockAll = false): SaveData {
    if (!this.storage) return createDefaultSave(unlockAll);
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return createDefaultSave(unlockAll);
      return sanitizeSaveData(JSON.parse(raw), unlockAll);
    } catch {
      return createDefaultSave(unlockAll);
    }
  }

  save(data: SaveData): void {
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
    } catch {
      // Ignore
    }
  }
}
