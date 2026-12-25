import { FAILURE_TITLES, MILESTONES } from '../catalog';
import type { FlightTelemetryDigest, GameEvent, MilestoneDef, RunResult } from '../types/contracts';

/**
 * Pure zero-money RunResult wrapper for stateless headless runs in src/physics/.
 * Stateful economic settlement lives exclusively in src/economy/.
 */
export function buildHeadlessRunResult(
  digest: FlightTelemetryDigest,
  prevBestDistance: number,
  reachedMilestones: readonly string[],
  events: readonly GameEvent[]
): RunResult {
  const effectiveDistance = Math.max(0, digest.xFinal);
  const isNewRecord =
    digest.titleId !== FAILURE_TITLES.burst.id &&
    effectiveDistance > prevBestDistance;

  const reachedSet = new Set(reachedMilestones);
  const newMilestones: MilestoneDef[] =
    digest.titleId === FAILURE_TITLES.burst.id
      ? []
      : MILESTONES.filter(
          (m) => effectiveDistance >= m.distance && !reachedSet.has(m.id)
        );

  return {
    xFinal: digest.xFinal,
    peakAltitude: digest.peakAltitude,
    peakSpeed: digest.peakSpeed,
    peakQ: digest.peakQ,
    flightTime: digest.flightTime,
    totalRollDeg: digest.totalRollDeg,
    titleId: digest.titleId,
    title: digest.title,
    diagnosis: digest.diagnosis,
    isFailure: digest.isFailure,
    isNewRecord,
    prevBestDistance,
    newMilestones,
    rewardBreakdown: {
      distanceReward: 0,
      recordReward: 0,
      milestoneReward: 0,
      failureSubsidy: 0,
      discoveryReward: 0,
      newDiscoveries: [],
      total: 0,
    },
    events: [...events],
    digest,
  };
}
