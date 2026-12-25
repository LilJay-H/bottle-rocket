import { PARTS_BY_ID, PROPELLANTS_BY_ID } from '../catalog';
import type {
  DiyConfig,
  LaunchParams,
  Loadout,
  PinComparisonResult,
  PinnedExperiment,
  TrajectoryPoint,
  WaterBucket,
  WeatherKind,
} from '../types/contracts';

/**
 * Classify 0.5L mineral bottle fill ratios into T1 water-ratio experiment buckets:
 * low (<10%), mid (30%..40%), high (>65%).
 */
export function classifyWaterBucket(
  bottleId: string,
  fillRatio: number,
  burstOccurred: boolean
): WaterBucket | null {
  if (burstOccurred || bottleId !== 'bottle_mineral') return null;
  if (!Number.isFinite(fillRatio)) return null;
  if (fillRatio < 0.1) return 'low';
  if (fillRatio >= 0.3 && fillRatio <= 0.4) return 'mid';
  if (fillRatio > 0.65) return 'high';
  return null;
}

export function mergeWaterBuckets(
  existing: readonly WaterBucket[],
  bucket: WaterBucket | null
): WaterBucket[] {
  if (!bucket || existing.includes(bucket)) return [...existing];
  return [...existing, bucket];
}

function fnv1aHex(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Deterministic quantized experiment fingerprint (for notebook deduplication & variable control).
 */
export function computeExperimentSignature(
  loadout: Readonly<Loadout>,
  diy: Readonly<DiyConfig>,
  launchParams: Readonly<LaunchParams>,
  weatherWindowIndex: number
): string {
  const qAngle = Math.round(launchParams.angleDeg / 2) * 2;
  const qFill = Math.round((launchParams.fillRatio * 100) / 2) * 2;
  const qPress = Math.round(launchParams.targetPressureBar / 0.2) * 2; // tenths
  const qBore = diy.nozzleBoreMm === null ? 'def' : String(Math.round(diy.nozzleBoreMm * 2) / 2);
  const qBalM = Math.round(diy.ballastMassKg * 200); // 5g bins
  const qBalS = Math.round(diy.ballastS * 20); // 0.05 bins
  const qFin = Math.round(diy.finScale * 20);
  const qInc = Math.round(diy.wingIncDeg * 2);
  const qTrim = Math.round(diy.trimDeg * 2);
  const qRail = Math.round(diy.launchRailLengthM * 20);

  const canonical = [
    loadout.bottle,
    loadout.nose,
    loadout.fins,
    loadout.nozzle,
    loadout.avionics,
    qAngle,
    qFill,
    qPress,
    qBore,
    qBalM,
    qBalS,
    qFin,
    qInc,
    qTrim,
    diy.tapeWraps,
    diy.waterproofTape ? 1 : 0,
    diy.propellantId,
    qRail,
    weatherWindowIndex,
  ].join('|');

  return `exp_${fnv1aHex(canonical)}`;
}

export interface CompareCurrentInput {
  readonly loadout: Readonly<Loadout>;
  readonly diy: Readonly<DiyConfig>;
  readonly launchParams: Readonly<LaunchParams>;
  readonly xFinal: number;
  readonly peakQ: number;
  readonly finBroken: boolean;
}

/**
 * Single-variable / few-variable scientific comparison against the player's Pinned baseline.
 */
export function compareWithPinned(
  pinned: PinnedExperiment | null,
  current: CompareCurrentInput
): PinComparisonResult | null {
  if (!pinned) return null;

  const sameShopLoadout =
    pinned.loadout.bottle === current.loadout.bottle &&
    pinned.loadout.nose === current.loadout.nose &&
    pinned.loadout.fins === current.loadout.fins &&
    pinned.loadout.nozzle === current.loadout.nozzle &&
    pinned.loadout.avionics === current.loadout.avionics;

  const changedVars: string[] = [];

  if (!sameShopLoadout) {
    const slots = ['bottle', 'nose', 'fins', 'nozzle', 'avionics'] as const;
    for (const s of slots) {
      if (pinned.loadout[s] !== current.loadout[s]) {
        const fromName = PARTS_BY_ID[pinned.loadout[s]]?.name ?? pinned.loadout[s];
        const toName = PARTS_BY_ID[current.loadout[s]]?.name ?? current.loadout[s];
        changedVars.push(`部件 ${fromName}→${toName}`);
      }
    }
  }

  // Launch parameters
  if (Math.abs(pinned.launchParams.angleDeg - current.launchParams.angleDeg) >= 1) {
    changedVars.push(
      `仰角 ${Math.round(pinned.launchParams.angleDeg)}°→${Math.round(current.launchParams.angleDeg)}°`
    );
  }
  if (Math.abs(pinned.launchParams.fillRatio - current.launchParams.fillRatio) >= 0.01 - 1e-9) {
    changedVars.push(
      `水量 ${Math.round(pinned.launchParams.fillRatio * 100)}%→${Math.round(current.launchParams.fillRatio * 100)}%`
    );
  }
  if (
    Math.abs(pinned.launchParams.targetPressureBar - current.launchParams.targetPressureBar) >=
    0.08
  ) {
    changedVars.push(
      `气压 ${pinned.launchParams.targetPressureBar.toFixed(1)}→${current.launchParams.targetPressureBar.toFixed(1)}bar`
    );
  }

  // DIY parameters
  const pDiy = pinned.diy;
  const cDiy = current.diy;
  if (Math.abs(pDiy.ballastMassKg - cDiy.ballastMassKg) >= 0.002) {
    changedVars.push(
      `配重 ${Math.round(pDiy.ballastMassKg * 1000)}g→${Math.round(cDiy.ballastMassKg * 1000)}g`
    );
  } else if (
    cDiy.ballastMassKg > 0 &&
    Math.abs(pDiy.ballastS - cDiy.ballastS) >= 0.03
  ) {
    changedVars.push(`配重位 ${pDiy.ballastS.toFixed(2)}→${cDiy.ballastS.toFixed(2)}`);
  }
  if (pDiy.nozzleBoreMm !== cDiy.nozzleBoreMm) {
    changedVars.push(
      `钻孔 ${pDiy.nozzleBoreMm ?? '默认'}mm→${cDiy.nozzleBoreMm ?? '默认'}mm`
    );
  }
  if (pDiy.propellantId !== cDiy.propellantId) {
    const pName = PROPELLANTS_BY_ID[pDiy.propellantId]?.name ?? pDiy.propellantId;
    const cName = PROPELLANTS_BY_ID[cDiy.propellantId]?.name ?? cDiy.propellantId;
    changedVars.push(`工质 ${pName}→${cName}`);
  }
  if (pDiy.tapeWraps !== cDiy.tapeWraps) {
    changedVars.push(`胶带 ${pDiy.tapeWraps}层→${cDiy.tapeWraps}层`);
  }
  if (pDiy.waterproofTape !== cDiy.waterproofTape) {
    changedVars.push(`防水封边 ${pDiy.waterproofTape ? '开' : '关'}→${cDiy.waterproofTape ? '开' : '关'}`);
  }
  if (Math.abs(pDiy.finScale - cDiy.finScale) >= 0.04) {
    changedVars.push(`尾翼 ${pDiy.finScale.toFixed(2)}x→${cDiy.finScale.toFixed(2)}x`);
  }
  if (Math.abs(pDiy.wingIncDeg - cDiy.wingIncDeg) >= 0.2) {
    changedVars.push(`安装角 ${pDiy.wingIncDeg.toFixed(1)}°→${cDiy.wingIncDeg.toFixed(1)}°`);
  }
  if (Math.abs(pDiy.trimDeg - cDiy.trimDeg) >= 0.1) {
    changedVars.push(`微配平 ${pDiy.trimDeg.toFixed(1)}°→${cDiy.trimDeg.toFixed(1)}°`);
  }
  if (Math.abs(pDiy.launchRailLengthM - cDiy.launchRailLengthM) >= 0.05) {
    changedVars.push(`导轨 ${pDiy.launchRailLengthM.toFixed(2)}m→${cDiy.launchRailLengthM.toFixed(2)}m`);
  }

  const deltaDistanceM = current.xFinal - pinned.xFinal;
  const deltaPeakQPa =
    pinned.peakQ !== undefined ? current.peakQ - pinned.peakQ : 0;

  const distSign = deltaDistanceM >= 0 ? '+' : '';
  const qNote =
    pinned.peakQ !== undefined && Math.abs(deltaPeakQPa) >= 20
      ? `峰值动压 ${deltaPeakQPa >= 0 ? '+' : ''}${Math.round(deltaPeakQPa)} Pa，`
      : '';
  const finNote =
    pinned.finBroken && !current.finBroken
      ? '尾翼保住了！'
      : !pinned.finBroken && current.finBroken
        ? '但尾翼被扯断了！'
        : '';

  let summaryText: string;
  if (changedVars.length === 0) {
    summaryText = `[同参数复测对照] 射程变化 ${distSign}${deltaDistanceM.toFixed(1)} m`;
  } else if (changedVars.length <= 2) {
    summaryText = `[仅微调: ${changedVars.join(' / ')}] ${qNote}${finNote}射程 ${distSign}${deltaDistanceM.toFixed(1)} m`;
  } else {
    summaryText = `[相对基准改动 ${changedVars.length} 项] ${qNote}${finNote}射程 ${distSign}${deltaDistanceM.toFixed(1)} m`;
  }

  return Object.freeze({
    sameShopLoadout,
    changedVars: Object.freeze(changedVars),
    deltaDistanceM,
    deltaPeakQPa,
    summaryText,
  });
}

export function createPinnedExperiment(input: {
  readonly id: string;
  readonly loadout: Readonly<Loadout>;
  readonly diy: Readonly<DiyConfig>;
  readonly launchParams: Readonly<LaunchParams>;
  readonly weatherKind: WeatherKind;
  readonly xFinal: number;
  readonly peakQ: number;
  readonly finBroken: boolean;
  readonly trail: readonly TrajectoryPoint[];
}): PinnedExperiment {
  return Object.freeze({
    id: input.id,
    label: `基准 ${input.xFinal.toFixed(1)}m`,
    loadout: Object.freeze({ ...input.loadout }),
    diy: Object.freeze({ ...input.diy }),
    launchParams: Object.freeze({ ...input.launchParams }),
    weatherKind: input.weatherKind,
    xFinal: input.xFinal,
    peakQ: input.peakQ,
    finBroken: input.finBroken,
    trail: Object.freeze(input.trail.map((p) => Object.freeze({ ...p }))),
  });
}
