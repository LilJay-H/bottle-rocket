import {
  DEFAULT_LOADOUT,
  DISCOVERIES,
  MILESTONES,
  PARTS_BY_ID,
} from '../catalog';
import type {
  DiscoveryDef,
  DiyConfig,
  FlightTelemetryDigest,
  GameEvent,
  LaunchParams,
  Loadout,
  MilestoneDef,
  PinComparisonResult,
  RunResult,
  WaterBucket,
  WeatherProfile,
} from '../types/contracts';
import { computeHwmReward } from './hwm';

export interface EconomySettlementInput {
  readonly digest: FlightTelemetryDigest;
  readonly prevBestDistance: number;
  readonly reachedMilestones: readonly string[];
  readonly claimedDiscoveries: readonly string[];
  readonly loadout: Readonly<Loadout>;
  readonly diy: Readonly<DiyConfig>;
  readonly launchParams: Readonly<LaunchParams>;
  readonly weather: Readonly<WeatherProfile>;
  readonly waterBucketsAfterFlight: readonly WaterBucket[];
  readonly pinComparison: PinComparisonResult | null;
  readonly flightMeta: {
    readonly smInitial: number;
    readonly smDry: number;
    readonly pSafeEffBar: number;
    readonly effectivePressureBar: number;
    readonly burstOccurred: boolean;
    readonly isSplit: boolean;
    readonly finBroken: boolean;
    readonly bottleVolumeL: number;
    readonly hasWettablePart: boolean;
    readonly events: readonly GameEvent[];
  };
}

export interface EconomySettlementOutput {
  readonly runResult: RunResult;
  readonly nextBestDistance: number;
  readonly nextReachedMilestones: readonly string[];
  readonly nextClaimedDiscoveries: readonly string[];
  readonly discoveryEvents: readonly GameEvent[];
}

function checkDiscoveryPredicate(
  discoveryId: string,
  input: EconomySettlementInput,
  effectiveDist: number
): boolean {
  const { digest, loadout, diy, weather, waterBucketsAfterFlight, pinComparison, flightMeta } =
    input;

  switch (discoveryId) {
    case 'disc_t1_first_fail':
      return digest.isFailure;

    case 'disc_t1_stable_launch':
      return (
        !flightMeta.burstOccurred &&
        Math.max(flightMeta.smInitial, flightMeta.smDry) > 0.05 &&
        effectiveDist >= 20
      );

    case 'disc_t1_water_curve':
      return (
        waterBucketsAfterFlight.includes('low') &&
        waterBucketsAfterFlight.includes('mid') &&
        waterBucketsAfterFlight.includes('high')
      );

    case 'disc_t1_red_edge':
      return (
        !flightMeta.burstOccurred &&
        flightMeta.effectivePressureBar >= 0.9 * flightMeta.pSafeEffBar - 1e-6
      );

    case 'disc_t2_fin_snap':
      return flightMeta.finBroken;

    case 'disc_t2_junk_limit':
      return (
        !flightMeta.burstOccurred &&
        flightMeta.bottleVolumeL <= 1.5 + 1e-6 &&
        effectiveDist >= 125
      );

    case 'disc_t2_propellant_debut':
      return (
        !flightMeta.burstOccurred &&
        diy.propellantId !== 'prop_water' &&
        effectiveDist >= 90
      );

    case 'disc_t2_control_var':
      return (
        !flightMeta.burstOccurred &&
        pinComparison !== null &&
        pinComparison.sameShopLoadout &&
        pinComparison.changedVars.length > 0 &&
        pinComparison.deltaDistanceM >= 25
      );

    case 'disc_t3_glide_master':
      return !flightMeta.burstOccurred && digest.coastingGainM >= 100;

    case 'disc_t3_thermal_rider':
      return !flightMeta.burstOccurred && digest.thermalGainM >= 5;

    case 'disc_t3_headwind_grit': {
      const avgWind = (weather.windGroundMs + weather.windUpperMs) * 0.5;
      return (
        !flightMeta.burstOccurred &&
        (weather.windGroundMs <= -1.5 || avgWind <= -1.5) &&
        effectiveDist >= 260
      );
    }

    case 'disc_t3_double_tamer':
      return (
        !flightMeta.burstOccurred &&
        loadout.bottle === 'bottle_double' &&
        !flightMeta.isSplit &&
        effectiveDist >= 320
      );

    case 'disc_w_shear_rider':
      return (
        !flightMeta.burstOccurred &&
        weather.kind === 'cloudy_shear' &&
        effectiveDist >= 80
      );

    case 'disc_w_rain_shield':
      return (
        !flightMeta.burstOccurred &&
        weather.kind === 'drizzle' &&
        diy.waterproofTape &&
        flightMeta.hasWettablePart &&
        !flightMeta.finBroken &&
        effectiveDist >= 20
      );

    case 'disc_w_hot_control':
      return (
        !flightMeta.burstOccurred &&
        weather.kind === 'clear_hot' &&
        effectiveDist >= 100
      );

    case 'disc_fun_syrup_lesson':
      return diy.propellantId === 'prop_syrup';

    default:
      return false;
  }
}

/**
 * Anti-grinding research-grant economy settlement (GDD v1.5 §1):
 * - Zero repeat distance reward ($0 when no new HWM, no new milestone, no new discovery).
 * - Piecewise monotonic integer-differential HWM reward.
 * - One-time tiered research quests (T1/T2/T3) + weather bounties + fun stamps.
 */
export function settleFlightEconomy(
  input: EconomySettlementInput
): EconomySettlementOutput {
  const {
    digest,
    prevBestDistance,
    reachedMilestones,
    claimedDiscoveries,
    pinComparison,
    flightMeta,
  } = input;

  const effectiveDistance = flightMeta.burstOccurred
    ? 0
    : Math.max(0, digest.xFinal);

  const isNewRecord =
    !flightMeta.burstOccurred && effectiveDistance > prevBestDistance;
  const nextBestDistance = isNewRecord ? effectiveDistance : prevBestDistance;

  // Strictly $0 repeat distance reward & $0 repeat failure subsidy
  const distanceReward = 0;
  const failureSubsidy = 0;
  const recordReward = isNewRecord
    ? computeHwmReward(prevBestDistance, nextBestDistance)
    : 0;

  const reachedSet = new Set(reachedMilestones);
  const newMilestones: MilestoneDef[] = flightMeta.burstOccurred
    ? []
    : MILESTONES.filter(
        (m) => effectiveDistance >= m.distance && !reachedSet.has(m.id)
      );
  const milestoneReward = newMilestones.reduce((acc, m) => acc + m.reward, 0);

  for (const m of newMilestones) {
    reachedSet.add(m.id);
  }

  // Evaluate one-time tiered research discoveries
  const claimedSet = new Set(claimedDiscoveries);
  const unlockHwm = nextBestDistance;
  const newDiscoveries: DiscoveryDef[] = [];
  const discoveryEvents: GameEvent[] = [];

  for (const disc of DISCOVERIES) {
    if (claimedSet.has(disc.id)) continue;
    if (unlockHwm < disc.unlockHwmM) continue;
    if (checkDiscoveryPredicate(disc.id, input, effectiveDistance)) {
      claimedSet.add(disc.id);
      newDiscoveries.push(disc);
      discoveryEvents.push({
        type: 'discovery_unlocked',
        time: digest.flightTime,
        discoveryId: disc.id,
        title: disc.title,
        reward: disc.reward,
      });
    }
  }

  const discoveryReward = newDiscoveries.reduce((acc, d) => acc + d.reward, 0);
  const total =
    distanceReward +
    recordReward +
    milestoneReward +
    failureSubsidy +
    discoveryReward;

  const combinedEvents: GameEvent[] = [
    ...flightMeta.events,
    ...discoveryEvents,
  ];

  const runResult: RunResult = {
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
      distanceReward,
      recordReward,
      milestoneReward,
      failureSubsidy,
      discoveryReward,
      newDiscoveries,
      total,
    },
    events: combinedEvents,
    digest,
    pinComparison,
  };

  return {
    runResult,
    nextBestDistance,
    nextReachedMilestones: Array.from(reachedSet),
    nextClaimedDiscoveries: Array.from(claimedSet),
    discoveryEvents,
  };
}

export interface RefundTransactionResult {
  readonly refunded: boolean;
  readonly refundAmount: number;
  readonly nextMoney: number;
  readonly nextUnlockedIds: readonly string[];
  readonly nextEquipped: Loadout;
}

/**
 * 100% lossless full-price part refund/swap (GDD v1.5 §1.1 #4).
 * Prevents any branch-purchase soft-lock and encourages weather-adaptive swapping.
 */
export function refundPartTransaction(
  partId: string,
  unlockedIds: readonly string[],
  equipped: Readonly<Loadout>,
  money: number
): RefundTransactionResult {
  const part = PARTS_BY_ID[partId];
  if (!part || part.price <= 0 || !unlockedIds.includes(partId)) {
    return {
      refunded: false,
      refundAmount: 0,
      nextMoney: money,
      nextUnlockedIds: [...unlockedIds],
      nextEquipped: { ...equipped },
    };
  }

  const nextUnlockedIds = unlockedIds.filter((id) => id !== partId);
  const nextEquipped: Loadout = { ...equipped };
  if (nextEquipped[part.slot] === partId) {
    nextEquipped[part.slot] = DEFAULT_LOADOUT[part.slot];
  }

  return {
    refunded: true,
    refundAmount: part.price,
    nextMoney: money + part.price,
    nextUnlockedIds,
    nextEquipped,
  };
}
