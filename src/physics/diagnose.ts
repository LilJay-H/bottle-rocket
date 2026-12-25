import {
  DISTANCE_TIER_TITLES,
  FAILURE_TITLES,
  PHYSICS_CONSTANTS,
} from '../catalog';
import type {
  FlightTelemetryDigest,
} from '../types/contracts';

const C = PHYSICS_CONSTANTS;

export interface DiagnoseFlightInput {
  readonly xFinal: number;
  readonly peakAltitude: number;
  readonly peakSpeed: number;
  readonly peakQ: number;
  readonly flightTime: number;
  readonly totalRollDeg: number;
  readonly fillRatio: number;
  readonly burstOccurred: boolean;
  readonly isSplit: boolean;
  readonly finBroken: boolean;
  readonly maxWetness?: number;
  readonly thermalGainM?: number;
  readonly coastingGainM?: number;
  readonly prevBestDistance?: number;
  readonly experimentSignature?: string;
}

/**
 * Pure stateless physical flight diagnostics (GDD §5.1–5.3 & v1.5 system decomposition).
 * Strictly ZERO money/economy calculations inside src/physics/.
 */
export function diagnoseFlight(input: DiagnoseFlightInput): FlightTelemetryDigest {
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
    maxWetness = 0,
    thermalGainM = 0,
    coastingGainM = 0,
    experimentSignature = '',
  } = input;

  // Priority 1..7 failure checks (strictly mutually exclusive)
  let titleId: string;
  let title: string;
  let diagnosis: string;
  let isFailure: boolean;

  if (burstOccurred) {
    const spec = FAILURE_TITLES.burst;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    isFailure = true;
  } else if (isSplit) {
    const spec = FAILURE_TITLES.bottle_split;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    isFailure = true;
  } else if (xFinal < 0) {
    const spec = FAILURE_TITLES.reverse_record;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    isFailure = true;
  } else if (finBroken) {
    const spec = FAILURE_TITLES.fin_snap;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    isFailure = true;
  } else if (fillRatio < 0.05 && xFinal < 15) {
    const spec = FAILURE_TITLES.dry_fart;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    isFailure = true;
  } else if (fillRatio > 0.65 && xFinal < 15) {
    const spec = FAILURE_TITLES.wet_shotput;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    isFailure = true;
  } else if (totalRollDeg >= 360) {
    const spec = FAILURE_TITLES.sky_gyro;
    titleId = spec.id;
    title = spec.title;
    diagnosis = spec.diagnosis;
    isFailure = true;
  } else {
    // Priority 8: distance-tiered success title
    const tier =
      DISTANCE_TIER_TITLES.find((t) => xFinal >= t.minDistance) ??
      DISTANCE_TIER_TITLES[DISTANCE_TIER_TITLES.length - 1];
    titleId = tier.id;
    title = tier.title;
    diagnosis = tier.diagnosis;
    isFailure = false;
  }

  const effectiveX = burstOccurred ? 0 : xFinal;
  const isValidFlight =
    !burstOccurred &&
    fillRatio >= C.WEATHER_VALID_MIN_FILL &&
    (flightTime >= C.WEATHER_VALID_MIN_TIME ||
      Math.abs(effectiveX) >= C.WEATHER_VALID_MIN_DIST);

  const triggeredDiscoveryIds: string[] = [];
  if (isFailure) triggeredDiscoveryIds.push('disc_t1_first_fail');
  if (finBroken) triggeredDiscoveryIds.push('disc_t2_fin_snap');
  if (!burstOccurred && coastingGainM >= 100) {
    triggeredDiscoveryIds.push('disc_t3_glide_master');
  }
  if (!burstOccurred && thermalGainM >= 5) {
    triggeredDiscoveryIds.push('disc_t3_thermal_rider');
  }

  return Object.freeze({
    xFinal: effectiveX,
    deltaBestM: burstOccurred ? 0 : Math.max(0, effectiveX - (input.prevBestDistance ?? 0)),
    peakAltitude,
    peakSpeed,
    peakQ,
    flightTime,
    totalRollDeg,
    maxWetness,
    thermalGainM,
    coastingGainM,
    isValidFlight,
    titleId,
    title,
    diagnosis,
    isFailure,
    triggeredDiscoveryIds: Object.freeze(triggeredDiscoveryIds),
    experimentSignature,
  });
}
