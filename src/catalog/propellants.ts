import type { PropellantDef, PropellantId } from '../types/contracts';
import rawPropellants from './propellants.json';

const VALID_IDS = new Set<PropellantId>([
  'prop_water',
  'prop_brine',
  'prop_soap',
  'prop_syrup',
  'prop_cola_mentos',
]);

function loadPropellants(): readonly PropellantDef[] {
  const seen = new Set<string>();
  const list = rawPropellants.map((item) => {
    if (!VALID_IDS.has(item.id as PropellantId)) {
      throw new Error(`Invalid propellant id "${item.id}" in propellants.json`);
    }
    if (seen.has(item.id)) {
      throw new Error(`Duplicate propellant id "${item.id}" in propellants.json`);
    }
    seen.add(item.id);

    if (!Number.isFinite(item.densityKgM3) || item.densityKgM3 <= 0) {
      throw new Error(`Invalid densityKgM3 on propellant "${item.id}"`);
    }
    if (
      !Number.isFinite(item.nozzleCdMod) ||
      item.nozzleCdMod <= 0 ||
      item.nozzleCdMod > 1.2
    ) {
      throw new Error(`Invalid nozzleCdMod on propellant "${item.id}"`);
    }
    if (!Number.isFinite(item.chemPressureBar) || item.chemPressureBar < 0) {
      throw new Error(`Invalid chemPressureBar on propellant "${item.id}"`);
    }
    if (
      !Number.isFinite(item.foamProtectRatio) ||
      item.foamProtectRatio < 0 ||
      item.foamProtectRatio > 1
    ) {
      throw new Error(`Invalid foamProtectRatio on propellant "${item.id}"`);
    }
    if (!Number.isFinite(item.unlockPrice) || item.unlockPrice < 0) {
      throw new Error(`Invalid unlockPrice on propellant "${item.id}"`);
    }
    if (!Number.isFinite(item.unlockHwmM) || item.unlockHwmM < 0) {
      throw new Error(`Invalid unlockHwmM on propellant "${item.id}"`);
    }

    return Object.freeze({
      ...item,
      id: item.id as PropellantId,
    });
  });

  if (!seen.has('prop_water')) {
    throw new Error('propellants.json must define default prop_water');
  }
  return Object.freeze(list);
}

export const PROPELLANTS: readonly PropellantDef[] = loadPropellants();

export const PROPELLANTS_BY_ID: Readonly<Record<PropellantId, PropellantDef>> =
  Object.freeze(
    PROPELLANTS.reduce(
      (acc, p) => {
        acc[p.id] = p;
        return acc;
      },
      {} as Record<PropellantId, PropellantDef>
    )
  );

export const DEFAULT_PROPELLANT_ID: PropellantId = 'prop_water';

export function getPropellant(id?: PropellantId | null): PropellantDef {
  if (id && PROPELLANTS_BY_ID[id]) {
    return PROPELLANTS_BY_ID[id];
  }
  return PROPELLANTS_BY_ID[DEFAULT_PROPELLANT_ID];
}
