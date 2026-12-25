import type {
  DiscoveryCategory,
  DiscoveryDef,
  DiscoveryTier,
} from '../types/contracts';
import rawDiscoveries from './discoveries.json';

const VALID_TIERS = new Set<DiscoveryTier>(['T1', 'T2', 'T3', 'weather', 'fun']);
const VALID_CATEGORIES = new Set<DiscoveryCategory>([
  'failure',
  'diy',
  'weather',
  'aerodynamics',
  'fun',
]);

function loadDiscoveries(): readonly DiscoveryDef[] {
  const seen = new Set<string>();
  const list = rawDiscoveries.map((item) => {
    if (!item.id || seen.has(item.id)) {
      throw new Error(`Invalid or duplicate discovery id "${item.id}" in discoveries.json`);
    }
    seen.add(item.id);
    if (!VALID_TIERS.has(item.tier as DiscoveryTier)) {
      throw new Error(`Invalid tier "${item.tier}" on discovery "${item.id}"`);
    }
    if (!VALID_CATEGORIES.has(item.category as DiscoveryCategory)) {
      throw new Error(`Invalid category "${item.category}" on discovery "${item.id}"`);
    }
    if (!Number.isFinite(item.unlockHwmM) || item.unlockHwmM < 0) {
      throw new Error(`Invalid unlockHwmM on discovery "${item.id}"`);
    }
    if (!Number.isFinite(item.reward) || item.reward < 0) {
      throw new Error(`Invalid reward on discovery "${item.id}"`);
    }
    return Object.freeze({
      ...item,
      tier: item.tier as DiscoveryTier,
      category: item.category as DiscoveryCategory,
    });
  });
  return Object.freeze(list);
}

export const DISCOVERIES: readonly DiscoveryDef[] = loadDiscoveries();

export const DISCOVERIES_BY_ID: Readonly<Record<string, DiscoveryDef>> = Object.freeze(
  DISCOVERIES.reduce(
    (acc, d) => {
      acc[d.id] = d;
      return acc;
    },
    {} as Record<string, DiscoveryDef>
  )
);
