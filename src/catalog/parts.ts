import type {
  AnyPart,
  AvionicsPart,
  BottlePart,
  FinsPart,
  Loadout,
  NosePart,
  NozzlePart,
  PartMaterial,
  PartSlot,
  ResolvedLoadout,
} from '../types/contracts';
import rawParts from './parts.json';

type RawPartsCatalog = typeof rawParts;

const VALID_MATERIALS = new Set<PartMaterial>([
  'pet',
  'paper',
  'foam',
  'balsa',
  'plastic',
  'metal',
]);

function assertMaterial(val: unknown, label: string): PartMaterial {
  if (typeof val !== 'string' || !VALID_MATERIALS.has(val as PartMaterial)) {
    throw new Error(`Invalid material "${String(val)}" on ${label} in parts.json`);
  }
  return val as PartMaterial;
}

function assertFiniteNumber(val: unknown, label: string): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`Invalid numeric field ${label} in parts.json`);
  }
  return val;
}

function loadBottles(items: RawPartsCatalog['bottles']): readonly BottlePart[] {
  return Object.freeze(
    items.map((item) => {
      if (item.slot !== 'bottle') {
        throw new Error(`Bottle part ${item.id} has invalid slot ${item.slot}`);
      }
      if (item.waterRange.length !== 2) {
        throw new Error(`Bottle part ${item.id} must have 2-element waterRange`);
      }
      assertFiniteNumber(item.mass, `${item.id}.mass`);
      assertFiniteNumber(item.volumeL, `${item.id}.volumeL`);
      assertFiniteNumber(item.pSafeBar, `${item.id}.pSafeBar`);
      assertFiniteNumber(item.pBurstBar, `${item.id}.pBurstBar`);
      if (item.pBurstBar <= item.pSafeBar) {
        throw new Error(`Bottle part ${item.id}: pBurstBar must exceed pSafeBar`);
      }
      return Object.freeze({
        ...item,
        slot: 'bottle' as const,
        material: assertMaterial(item.material, item.id),
        waterRange: [item.waterRange[0], item.waterRange[1]] as const,
        anchors: Object.freeze({ ...item.anchors }),
      });
    })
  );
}

function loadNoses(items: RawPartsCatalog['noses']): readonly NosePart[] {
  return Object.freeze(
    items.map((item) => {
      if (item.slot !== 'nose') {
        throw new Error(`Nose part ${item.id} has invalid slot ${item.slot}`);
      }
      assertFiniteNumber(item.mass, `${item.id}.mass`);
      assertFiniteNumber(item.cdMod, `${item.id}.cdMod`);
      assertFiniteNumber(item.copShift, `${item.id}.copShift`);
      return Object.freeze({
        ...item,
        slot: 'nose' as const,
        material: assertMaterial(item.material, item.id),
      });
    })
  );
}

function loadFins(items: RawPartsCatalog['fins']): readonly FinsPart[] {
  return Object.freeze(
    items.map((item) => {
      if (item.slot !== 'fins') {
        throw new Error(`Fins part ${item.id} has invalid slot ${item.slot}`);
      }
      assertFiniteNumber(item.mass, `${item.id}.mass`);
      assertFiniteNumber(item.areaFin, `${item.id}.areaFin`);
      assertFiniteNumber(item.areaWing, `${item.id}.areaWing`);
      assertFiniteNumber(item.arEff, `${item.id}.arEff`);
      const qBreak =
        item.qBreak === null
          ? Number.POSITIVE_INFINITY
          : assertFiniteNumber(item.qBreak, `${item.id}.qBreak`);
      return Object.freeze({
        ...item,
        slot: 'fins' as const,
        material: assertMaterial(item.material, item.id),
        qBreak,
      });
    })
  );
}

function loadNozzles(items: RawPartsCatalog['nozzles']): readonly NozzlePart[] {
  return Object.freeze(
    items.map((item) => {
      if (item.slot !== 'nozzle') {
        throw new Error(`Nozzle part ${item.id} has invalid slot ${item.slot}`);
      }
      assertFiniteNumber(item.mass, `${item.id}.mass`);
      assertFiniteNumber(item.diameterMm, `${item.id}.diameterMm`);
      const boreMinMm = assertFiniteNumber(item.boreMinMm, `${item.id}.boreMinMm`);
      const boreMaxMm = assertFiniteNumber(item.boreMaxMm, `${item.id}.boreMaxMm`);
      if (boreMinMm <= 0 || boreMinMm > boreMaxMm) {
        throw new Error(`Nozzle part ${item.id}: invalid boreMinMm/boreMaxMm`);
      }
      assertFiniteNumber(item.leakLoss, `${item.id}.leakLoss`);
      assertFiniteNumber(item.thrustBoost, `${item.id}.thrustBoost`);
      return Object.freeze({
        ...item,
        slot: 'nozzle' as const,
        material: assertMaterial(item.material, item.id),
        boreMinMm,
        boreMaxMm,
      });
    })
  );
}

function loadAvionics(items: RawPartsCatalog['avionics']): readonly AvionicsPart[] {
  return Object.freeze(
    items.map((item) => {
      if (item.slot !== 'avionics') {
        throw new Error(`Avionics part ${item.id} has invalid slot ${item.slot}`);
      }
      assertFiniteNumber(item.mass, `${item.id}.mass`);
      assertFiniteNumber(item.ctrlTorqueBase, `${item.id}.ctrlTorqueBase`);
      assertFiniteNumber(item.ctrlTorqueQ, `${item.id}.ctrlTorqueQ`);
      assertFiniteNumber(item.gyroDamping, `${item.id}.gyroDamping`);
      assertFiniteNumber(item.activeTrimDragFactor, `${item.id}.activeTrimDragFactor`);
      assertFiniteNumber(item.glideArBonus, `${item.id}.glideArBonus`);
      return Object.freeze({
        ...item,
        slot: 'avionics' as const,
        material: assertMaterial(item.material, item.id),
      });
    })
  );
}

export const BOTTLE_PARTS: readonly BottlePart[] = loadBottles(rawParts.bottles);
export const NOSE_PARTS: readonly NosePart[] = loadNoses(rawParts.noses);
export const FINS_PARTS: readonly FinsPart[] = loadFins(rawParts.fins);
export const NOZZLE_PARTS: readonly NozzlePart[] = loadNozzles(rawParts.nozzles);
export const AVIONICS_PARTS: readonly AvionicsPart[] = loadAvionics(rawParts.avionics);

export const ALL_PARTS: readonly AnyPart[] = Object.freeze([
  ...BOTTLE_PARTS,
  ...NOSE_PARTS,
  ...FINS_PARTS,
  ...NOZZLE_PARTS,
  ...AVIONICS_PARTS,
]);

function buildPartsById(parts: readonly AnyPart[]): Readonly<Record<string, AnyPart>> {
  const map: Record<string, AnyPart> = {};
  for (const part of parts) {
    if (map[part.id]) {
      throw new Error(`Duplicate part id "${part.id}" in parts.json`);
    }
    if (part.price < 0 || part.mass < 0) {
      throw new Error(`Negative price or mass on part "${part.id}" in parts.json`);
    }
    map[part.id] = part;
  }
  return Object.freeze(map);
}

export const PARTS_BY_ID: Readonly<Record<string, AnyPart>> = buildPartsById(ALL_PARTS);

export const PARTS_BY_SLOT: Readonly<Record<PartSlot, readonly AnyPart[]>> = Object.freeze({
  bottle: BOTTLE_PARTS,
  nose: NOSE_PARTS,
  fins: FINS_PARTS,
  nozzle: NOZZLE_PARTS,
  avionics: AVIONICS_PARTS,
});

export const SLOT_LABELS: Readonly<Record<PartSlot, string>> = Object.freeze({
  bottle: rawParts.slotLabels.bottle,
  nose: rawParts.slotLabels.nose,
  fins: rawParts.slotLabels.fins,
  nozzle: rawParts.slotLabels.nozzle,
  avionics: rawParts.slotLabels.avionics,
});

export const SLOT_ORDER: readonly PartSlot[] = Object.freeze(
  rawParts.slotOrder.map((s) => s as PartSlot)
);

export const DEFAULT_LOADOUT: Readonly<Loadout> = Object.freeze({
  ...rawParts.defaultLoadout,
});

// Validate default loadout references exist
for (const slot of SLOT_ORDER) {
  const id = DEFAULT_LOADOUT[slot];
  if (!PARTS_BY_ID[id] || PARTS_BY_ID[id].slot !== slot) {
    throw new Error(`Invalid defaultLoadout entry for slot "${slot}": "${id}"`);
  }
}

export const FREE_PART_IDS: readonly string[] = Object.freeze(
  ALL_PARTS.filter((p) => p.price === 0).map((p) => p.id)
);

export function resolveLoadout(loadout: Loadout): ResolvedLoadout {
  const bottle = (PARTS_BY_ID[loadout.bottle] ?? BOTTLE_PARTS[0]) as BottlePart;
  const nose = (PARTS_BY_ID[loadout.nose] ?? NOSE_PARTS[0]) as NosePart;
  const fins = (PARTS_BY_ID[loadout.fins] ?? FINS_PARTS[0]) as FinsPart;
  const nozzle = (PARTS_BY_ID[loadout.nozzle] ?? NOZZLE_PARTS[0]) as NozzlePart;
  const avionics = (PARTS_BY_ID[loadout.avionics] ?? AVIONICS_PARTS[0]) as AvionicsPart;
  return { bottle, nose, fins, nozzle, avionics };
}
