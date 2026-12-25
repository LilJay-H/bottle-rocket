import type { MilestoneDef } from '../types/contracts';
import rawMilestones from './milestones.json';

const VALID_VISUAL_KINDS = new Set<MilestoneDef['visualKind']>([
  'sandbox',
  'wall',
  'shop',
  'lake',
  'bridge',
  'tower',
]);

function validateMilestones(items: typeof rawMilestones): readonly MilestoneDef[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('milestones.json must contain a non-empty array');
  }
  const seenIds = new Set<string>();
  let prevDist = -Infinity;

  const validated = items.map((m) => {
    if (seenIds.has(m.id)) {
      throw new Error(`Duplicate milestone id "${m.id}" in milestones.json`);
    }
    seenIds.add(m.id);
    if (!Number.isFinite(m.distance) || m.distance <= prevDist) {
      throw new Error(`Milestones must be strictly sorted by ascending distance (${m.id})`);
    }
    prevDist = m.distance;
    if (!Number.isFinite(m.reward) || m.reward < 0) {
      throw new Error(`Invalid reward on milestone "${m.id}"`);
    }
    if (!VALID_VISUAL_KINDS.has(m.visualKind as MilestoneDef['visualKind'])) {
      throw new Error(`Invalid visualKind "${m.visualKind}" on milestone "${m.id}"`);
    }
    return Object.freeze({
      id: m.id,
      distance: m.distance,
      name: m.name,
      reward: m.reward,
      visualKind: m.visualKind as MilestoneDef['visualKind'],
    });
  });

  return Object.freeze(validated);
}

export const MILESTONES: readonly MilestoneDef[] = validateMilestones(rawMilestones);
