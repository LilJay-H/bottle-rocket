import {
  DISTANCE_TIER_TITLES,
  FAILURE_TITLES,
  MILESTONES,
  PHYSICS_CONSTANTS,
} from '../catalog';
import type { GameEvent, MilestoneDef, RunResult } from '../types/contracts';

const C = PHYSICS_CONSTANTS;

export interface DiagnoseInput {
  xFinal: number;
  peakAltitude: number;
  peakSpeed: number;
  peakQ: number;
  flightTime: number;
  totalRollDeg: number;
  fillRatio: number;
  burstOccurred: boolean;
  isSplit: boolean;
  finBroken: boolean;
  prevBestDistance: number;
  reachedMilestones: readonly string[];
  events: readonly GameEvent[];
}

/**
 * Mutually exclusive title & physics diagnosis engine (GDD §5.1, §5.2, §5.3).
 * Strictly evaluates priorities 1 -> 8 with unique hit.
 */
export function buildRunResult(input: DiagnoseInput): RunResult {
  const {
    xFinal,
    peakAltitude,
    peakSpeed,
    peakQ,
    flightTime,
    totalRollDeg,
    fillRatio,
    burstOccurred,
    isSplit,
    finBroken,
    prevBestDistance,
    reachedMilestones,
    events,
  } = input;

  // Priority 1..7 failure checks (strictly exclusive)
  let titleId: string;
  let title: string;
  let diagnosis: string;
  let failureSubsidy: number;
  let isFailure: boolean;

  if (burstOccurred) {
    const spec = FAILURE_TITLES.burst;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    failureSubsidy = spec.subsidy;
    isFailure = true;
  } else if (isSplit) {
    const spec = FAILURE_TITLES.bottle_split;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    failureSubsidy = spec.subsidy;
    isFailure = true;
  } else if (xFinal < 0) {
    const spec = FAILURE_TITLES.reverse_record;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    failureSubsidy = spec.subsidy;
    isFailure = true;
  } else if (finBroken) {
    const spec = FAILURE_TITLES.fin_snap;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    failureSubsidy = spec.subsidy;
    isFailure = true;
  } else if (fillRatio < 0.05 && xFinal < 15) {
    const spec = FAILURE_TITLES.dry_fart;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    failureSubsidy = spec.subsidy;
    isFailure = true;
  } else if (fillRatio > 0.65 && xFinal < 15) {
    const spec = FAILURE_TITLES.wet_shotput;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    failureSubsidy = spec.subsidy;
    isFailure = true;
  } else if (totalRollDeg >= 360) {
    const spec = FAILURE_TITLES.sky_gyro;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    failureSubsidy = spec.subsidy;
    isFailure = true;
  } else {
    // Priority 8: distance-tiered success title
    const tier =
      DISTANCE_TIER_TITLES.find((t) => xFinal >= t.minDistance) ??
      DISTANCE_TIER_TITLES[DISTANCE_TIER_TITLES.length - 1];
    titleId = tier.id;
    title = tier.title;
    diagnosis = tier.diagnosis;
    failureSubsidy = 0;
    isFailure = false;
  }

  const effectiveDistance = burstOccurred ? 0 : Math.max(0, xFinal);
  const distanceReward = Math.floor(effectiveDistance * C.DISTANCE_REWARD_RATE);
  const isNewRecord = !burstOccurred && effectiveDistance > prevBestDistance;
  const recordReward = isNewRecord
    ? Math.floor((effectiveDistance - prevBestDistance) * C.RECORD_REWARD_RATE)
    : 0;

  const reachedSet = new Set(reachedMilestones);
  const newMilestones: MilestoneDef[] = burstOccurred
    ? []
    : MILESTONES.filter(
        (m) => effectiveDistance >= m.distance && !reachedSet.has(m.id)
      );
  const milestoneReward = newMilestones.reduce((acc, m) => acc + m.reward, 0);

  const total =
    distanceReward + recordReward + milestoneReward + failureSubsidy;

  return {
    xFinal: burstOccurred ? 0 : xFinal,
    peakAltitude,
    peakSpeed,
    peakQ,
    flightTime,
    totalRollDeg,
    titleId,
    title,
    diagnosis,
    isFailure,
    isNewRecord,
    prevBestDistance,
    newMilestones,
    rewardBreakdown: {
      distanceReward,
      recordReward,
      milestoneReward,
      failureSubsidy,
      total,
    },
    events: [...events],
  };
}
