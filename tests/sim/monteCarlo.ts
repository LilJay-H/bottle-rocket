import gameplay from '../../src/catalog/gameplay.json';
import {
  ALL_PARTS,
  BOTTLE_PARTS,
  DEFAULT_LOADOUT,
  FREE_PART_IDS,
  MILESTONES,
  PARTS_BY_ID,
  PARTS_BY_SLOT,
  PHYSICS_CONSTANTS,
  resolveLoadout,
} from '../../src/catalog';
import {
  createRng,
  evaluateLoadout,
  runHeadlessFlight,
  sanitizeLaunchParams,
} from '../../src/physics';
import type { SeededRng } from '../../src/physics';
import type {
  AnyPart,
  HeadlessControlScript,
  LaunchParams,
  Loadout,
  PartSlot,
} from '../../src/types/contracts';

const C = PHYSICS_CONSTANTS;

type StrategyId = 'novice' | 'steady' | 'gambler';

interface CareerSummary {
  strategy: StrategyId;
  seed: number;
  launches: number;
  validFlights: number;
  firstUpgradeLaunch: number | null;
  cleared550: boolean;
  clearLaunch: number | null;
  bestDistance: number;
  finalMoney: number;
  milestonesReached: string[];
  economicDeadlock: boolean;
  unlockedParts: string[];
  partFlightCounts: Record<string, number>;
  titleCounts: Record<string, number>;
  failureCount: number;
  burstCount: number;
  splitCount: number;
  finSnapCount: number;
  nanCount: number;
  stuckCount: number;
  anomalyNotes: string[];
}

interface StrategyAggregate {
  strategy: StrategyId;
  label: string;
  careers: number;
  totalLaunches: number;
  firstUpgradeP50: number | null;
  firstUpgradeP90: number | null;
  firstUpgradeRate: number;
  clear550Rate: number;
  clear550P50: number | null;
  clear550P90: number | null;
  bestDistanceP50: number;
  bestDistanceP90: number;
  deadlockRate: number;
  failureRate: number;
  burstRate: number;
  splitRate: number;
  finSnapRate: number;
  milestoneRates: Record<string, number>;
  partUnlockRates: Record<string, number>;
  partFlightShare: Record<string, number>;
  titleDistribution: Record<string, number>;
  nanCount: number;
  stuckCount: number;
}

const STRATEGY_LABELS: Record<StrategyId, string> = {
  novice: '新手乱装派 (Novice Chaotic)',
  steady: '稳健升级派 (Steady Rational)',
  gambler: '红区赌徒派 (Red-Zone Gambler)',
};

const MAX_LAUNCHES_PER_CAREER = 50;
const CAREERS_PER_STRATEGY = 500; // 3 x 500 = 1500 full careers

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return sorted[idx];
}

function rollNewWind(rng: SeededRng, ensureNonZero: boolean): number {
  let w = rng.range(C.WIND_MIN, C.WIND_MAX);
  if (ensureNonZero && Math.abs(w) < 0.5) {
    w = w >= 0 ? 0.8 : -0.8;
  }
  return Math.round(w * 10) / 10;
}

function makeControlScript(
  strategy: StrategyId,
  loadout: Loadout,
  rng: SeededRng
): HeadlessControlScript | undefined {
  const { avionics } = resolveLoadout(loadout);
  if (!avionics.hasPitchControl && !avionics.hasStage2) return undefined;

  if (strategy === 'novice') {
    const forgetDeploy = rng.next() < 0.45;
    const randomDeployTime = 0.7 + rng.next() * 2.5;
    const bias = rng.next() < 0.5 ? 1 : -1;
    return (s) => {
      const deployStage2 =
        !forgetDeploy &&
        s.canDeployStage2 &&
        !s.stageDeployed &&
        s.t >= randomDeployTime;
      const pitchInput: -1 | 0 | 1 =
        !s.onGround && Math.floor(s.t * 2) % 3 === 0 ? bias : 0;
      return { pitchInput, deployStage2 };
    };
  }

  // Steady or Gambler active glide controller with realistic human jitter
  const apexWindow = strategy === 'steady' ? 4.8 : 6.0;
  const deployOffset = rng.range(-1.5, 1.5);
  const targetAlphaDeg =
    strategy === 'steady' ? rng.range(5.5, 8.0) : rng.range(4.5, 9.5);
  const targetAlphaRad = (targetAlphaDeg * Math.PI) / 180;

  return (s) => {
    const deployStage2 =
      s.canDeployStage2 &&
      !s.stageDeployed &&
      s.vy <= apexWindow + deployOffset &&
      s.vy >= -(apexWindow + Math.abs(deployOffset));

    let pitchInput: -1 | 0 | 1 = 0;
    const shouldGlide =
      !s.onGround &&
      !s.finBroken &&
      (s.stageDeployed ||
        (s.airTailDone && s.vy < 3.0 && resolveLoadout(loadout).fins.areaWing > 0.02));

    if (shouldGlide) {
      const err = targetAlphaRad - s.alpha - 0.2 * s.omega;
      if (err > 0.015) pitchInput = 1;
      else if (err < -0.015) pitchInput = -1;
    }
    return { pitchInput, deployStage2 };
  };
}

// Memoized deterministic range estimator for Steady strategy decision-making
const steadyEvalCache = new Map<string, { x: number; finBroken: boolean; smDry: number }>();

function estimateSafePerformance(loadout: Loadout): {
  x: number;
  finBroken: boolean;
  smDry: number;
} {
  const key = `${loadout.bottle}|${loadout.nose}|${loadout.fins}|${loadout.nozzle}|${loadout.avionics}`;
  const cached = steadyEvalCache.get(key);
  if (cached) return cached;

  const { bottle, fins, avionics } = resolveLoadout(loadout);
  const angleDeg = avionics.hasStage2 || fins.areaWing > 0.05 ? 50 : 45;
  const res = runHeadlessFlight(
    loadout,
    { angleDeg, fillRatio: 0.35, targetPressureBar: bottle.pSafeBar },
    {
      windSpeed: 0,
      seed: 999,
      controlScript:
        avionics.hasPitchControl || avionics.hasStage2
          ? (s) => {
              const deployStage2 =
                s.canDeployStage2 && !s.stageDeployed && s.vy <= 4.5 && s.vy >= -4.5;
              let pitchInput: -1 | 0 | 1 = 0;
              if (
                !s.onGround &&
                !s.finBroken &&
                (s.stageDeployed || (s.airTailDone && s.vy < 2 && fins.areaWing > 0.02))
              ) {
                const err = (6.5 * Math.PI) / 180 - s.alpha - 0.2 * s.omega;
                if (err > 0.01) pitchInput = 1;
                else if (err < -0.01) pitchInput = -1;
              }
              return { pitchInput, deployStage2 };
            }
          : undefined,
    }
  );
  const out = { x: res.xFinal, finBroken: res.finBroken, smDry: res.smDry };
  steadyEvalCache.set(key, out);
  return out;
}

function chooseBestOwnedLoadout(
  unlockedSet: Set<string>,
  current: Loadout,
  strategy: StrategyId,
  rng: SeededRng
): Loadout {
  if (strategy === 'novice') {
    // Novice sometimes randomly swaps an owned part in one slot
    if (rng.next() < 0.25) {
      const slots: PartSlot[] = ['bottle', 'nose', 'fins', 'nozzle', 'avionics'];
      const slot = slots[Math.floor(rng.next() * slots.length)];
      const ownedInSlot = PARTS_BY_SLOT[slot].filter((p) => unlockedSet.has(p.id));
      if (ownedInSlot.length > 0) {
        const pick = ownedInSlot[Math.floor(rng.next() * ownedInSlot.length)];
        return { ...current, [slot]: pick.id };
      }
    }
    return current;
  }

  // Steady / Gambler: coordinate-ascent over owned parts to pick best non-breaking stable setup
  let best = { ...current };
  let bestPerf = estimateSafePerformance(best);
  const scorePerf = (p: { x: number; finBroken: boolean; smDry: number }) =>
    p.x - (p.finBroken ? 120 : 0) - (p.smDry < 0.02 ? 60 : 0);

  for (let pass = 0; pass < 2; pass++) {
    const slots: PartSlot[] = ['bottle', 'fins', 'nozzle', 'nose', 'avionics'];
    for (const slot of slots) {
      for (const part of PARTS_BY_SLOT[slot]) {
        if (!unlockedSet.has(part.id) || best[slot] === part.id) continue;
        const cand: Loadout = { ...best, [slot]: part.id };
        const perf = estimateSafePerformance(cand);
        if (scorePerf(perf) > scorePerf(bestPerf) + 0.5) {
          best = cand;
          bestPerf = perf;
        }
      }
    }
  }
  return best;
}

function tryBuyUpgrades(
  strategy: StrategyId,
  money: number,
  unlockedSet: Set<string>,
  loadout: Loadout,
  rng: SeededRng,
  personality: {
    preferDouble: boolean;
    preferGlider: boolean;
    preferNarrow: boolean;
    preferFoam: boolean;
    patience: number; // how willing to save for next tier
  }
): { money: number; loadout: Loadout; boughtAny: boolean } {
  let curMoney = money;
  let curLoadout = { ...loadout };
  let boughtAny = false;

  const unowned = () => ALL_PARTS.filter((p) => !unlockedSet.has(p.id));

  if (strategy === 'novice') {
    // Novice buys at most 1 affordable random part per visit (weighted slightly to cheaper parts)
    const affordable = unowned().filter((p) => p.price <= curMoney);
    if (affordable.length > 0 && rng.next() < 0.85) {
      const weights = affordable.map((p) => 1 / Math.sqrt(Math.max(10, p.price)));
      const totalW = weights.reduce((a, b) => a + b, 0);
      let r = rng.next() * totalW;
      let picked = affordable[0];
      for (let i = 0; i < affordable.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          picked = affordable[i];
          break;
        }
      }
      curMoney -= picked.price;
      unlockedSet.add(picked.id);
      curLoadout = { ...curLoadout, [picked.slot]: picked.id };
      boughtAny = true;
    }
    return { money: curMoney, loadout: curLoadout, boughtAny };
  }

  if (strategy === 'gambler') {
    // Gambler prioritizes high-pressure/high-risk toys (bottles, valves, double bottle, stage2)
    // buys aggressively whenever affordable
    for (let iter = 0; iter < 3; iter++) {
      const affordable = unowned().filter((p) => p.price <= curMoney);
      if (affordable.length === 0) break;

      const basePerf = estimateSafePerformance(curLoadout);
      let bestPart: AnyPart | null = null;
      let bestScore = -Infinity;

      for (const p of affordable) {
        const cand: Loadout = { ...curLoadout, [p.slot]: p.id };
        const perf = estimateSafePerformance(cand);
        let gain = perf.x - basePerf.x;
        // Gambler bias toward risky / high-burst parts
        if (p.id === 'bottle_double') gain += 45;
        if (p.id === 'bottle_soda') gain += 80;
        if (p.id === 'bottle_cola') gain += 35;
        if (p.id === 'nozzle_valve') gain += 45;
        if (p.id === 'avionics_stage2') gain += 120;
        if (p.id === 'fins_cardboard' && curLoadout.fins === 'fins_none') gain += 30;
        if (p.id === 'fins_plastic' && curLoadout.bottle !== 'bottle_mineral') gain += 40;
        if (p.id === 'fins_balsa_glider' && personality.preferGlider) gain += 30;
        if (p.id === 'nose_foam' && personality.preferFoam) gain += 12;

        // Add slight noise so gamblers explore variety
        const score = gain + rng.range(-8, 12);
        if (score > bestScore && gain > 2) {
          bestScore = score;
          bestPart = p;
        }
      }

      if (!bestPart) break;
      curMoney -= bestPart.price;
      unlockedSet.add(bestPart.id);
      curLoadout = chooseBestOwnedLoadout(unlockedSet, {
        ...curLoadout,
        [bestPart.slot]: bestPart.id,
      }, strategy, rng);
      boughtAny = true;
    }
    return { money: curMoney, loadout: curLoadout, boughtAny };
  }

  // Steady Rational player:
  // Evaluates all unowned parts by performance gain (and saves if a high-impact upgrade is close)
  for (let iter = 0; iter < 3; iter++) {
    const candidates = unowned();
    if (candidates.length === 0) break;

    const basePerf = estimateSafePerformance(curLoadout);
    const baseEval = evaluateLoadout(curLoadout, 0);

    // Score each candidate part by how much range / stability it adds (considering owned combos)
    const scored = candidates.map((p) => {
      const nextSet = new Set(unlockedSet);
      nextSet.add(p.id);
      const bestWithPart = chooseBestOwnedLoadout(
        nextSet,
        { ...curLoadout, [p.slot]: p.id },
        'steady',
        rng
      );
      const perf = estimateSafePerformance(bestWithPart);
      let gain = perf.x - basePerf.x;
      if (baseEval.sm < 0.05 && perf.smDry >= 0.05) {
        gain += 40; // Strong incentive to fix red stability first
      }
      if (basePerf.finBroken && !perf.finBroken) {
        gain += 60; // Fix broken fins immediately
      }
      // Subtle player-taste variety among close mid-tier options
      if (p.id === 'bottle_double' && personality.preferDouble) gain += 18;
      if (p.id === 'fins_balsa_glider' && personality.preferGlider) gain += 16;
      if (p.id === 'nozzle_narrow' && personality.preferNarrow) gain += 12;
      if (p.id === 'nose_foam' && personality.preferFoam) gain += 10;

      // Synergy awareness: a rational player knows upgrading to a high-pressure bottle
      // or sturdy plastic fins unlocks the next tier even if the 1st half alone snaps cardboard fins
      if (p.id === 'fins_plastic' && curLoadout.fins === 'fins_cardboard' && curMoney >= 75) {
        gain += 25;
      }
      if (
        (p.id === 'bottle_cola' || p.id === 'bottle_double' || p.id === 'bottle_soda') &&
        curLoadout.fins === 'fins_cardboard'
      ) {
        const withPlastic = estimateSafePerformance({
          ...curLoadout,
          bottle: p.id,
          fins: 'fins_plastic',
        });
        gain = Math.max(gain, (withPlastic.x - basePerf.x) * 0.45);
      }

      const valuePerDollar = gain / Math.max(15, p.price);
      return { part: p, gain, valuePerDollar, nextLoadout: bestWithPart };
    });

    // Check if there is a major upcoming upgrade worth saving for
    const affordable = scored.filter((s) => s.part.price <= curMoney && s.gain > 3);
    const saveTargets = scored.filter(
      (s) =>
        s.part.price > curMoney &&
        s.part.price <= curMoney + 110 * personality.patience &&
        s.gain >= 45
    );

    if (affordable.length === 0) break;

    affordable.sort((a, b) => b.valuePerDollar - a.valuePerDollar);
    const bestAff = affordable[0];

    // If a big upgrade is close and best affordable is minor (<20m gain), save money instead
    if (
      saveTargets.length > 0 &&
      bestAff.gain < 22 &&
      curMoney >= 60 &&
      basePerf.smDry >= 0.05
    ) {
      break;
    }

    curMoney -= bestAff.part.price;
    unlockedSet.add(bestAff.part.id);
    curLoadout = bestAff.nextLoadout;
    boughtAny = true;
  }

  return { money: curMoney, loadout: curLoadout, boughtAny };
}

function chooseLaunchParams(
  strategy: StrategyId,
  loadout: Loadout,
  windSpeed: number,
  recentBursts: number,
  rng: SeededRng
): LaunchParams {
  const { bottle, fins, avionics } = resolveLoadout(loadout);

  if (strategy === 'novice') {
    const rFill = rng.next();
    let fillRatio: number;
    if (rFill < 0.09) fillRatio = rng.range(0.0, 0.045); // dry fart!
    else if (rFill < 0.18) fillRatio = rng.range(0.66, 0.8); // wet shotput!
    else fillRatio = rng.range(0.18, 0.62);

    const angleDeg = rng.range(20, 82);
    const goRed = rng.next() < 0.16;
    const targetPressureBar = goRed
      ? rng.range(bottle.pSafeBar, bottle.pBurstBar)
      : rng.range(Math.max(1.5, bottle.pSafeBar * 0.68), bottle.pSafeBar);

    return sanitizeLaunchParams(loadout, { angleDeg, fillRatio, targetPressureBar });
  }

  if (strategy === 'steady') {
    const isGlider = avionics.hasStage2 || fins.areaWing > 0.05;
    // Slight wind compensation: lower angle into headwind, higher in tailwind
    const baseAngle = isGlider ? 50 : 45;
    const windComp = windSpeed < -1 ? -3 : windSpeed > 1 ? 2 : 0;
    const angleDeg = baseAngle + windComp + rng.range(-3, 3);
    const fillRatio = rng.range(0.32, 0.39);
    // Always safe pressure (zero burst risk)
    const targetPressureBar = bottle.pSafeBar;
    return sanitizeLaunchParams(loadout, { angleDeg, fillRatio, targetPressureBar });
  }

  // Gambler: intentionally pushes into red zone most flights
  const isGlider = avionics.hasStage2 || fins.areaWing > 0.05;
  const angleDeg = (isGlider ? 49 : 44) + rng.range(-5, 5);
  const fillRatio = rng.range(0.29, 0.43);
  const redSpan = bottle.pBurstBar - bottle.pSafeBar;
  const overFrac =
    recentBursts >= 2 ? rng.range(0.05, 0.35) : rng.range(0.22, 0.88);
  const targetPressureBar = bottle.pSafeBar + redSpan * overFrac;

  return sanitizeLaunchParams(loadout, { angleDeg, fillRatio, targetPressureBar });
}

function simulateCareer(strategy: StrategyId, seed: number): CareerSummary {
  const rng = createRng(seed);
  let money: number = C.INITIAL_MONEY;
  let bestDistance = 0;
  let launchCount = 0;
  let validFlightCount = 0;
  let windIntroduced = false;
  let currentWindSpeed = 0;
  let recentBursts = 0;

  const unlockedSet = new Set<string>(FREE_PART_IDS);
  const reachedMilestones = new Set<string>();
  let loadout: Loadout = { ...DEFAULT_LOADOUT };

  const personality = {
    preferDouble: rng.next() < 0.45,
    preferGlider: rng.next() < 0.45,
    preferNarrow: rng.next() < 0.35,
    preferFoam: rng.next() < 0.4,
    patience: rng.range(0.4, 1.3),
  };

  let firstUpgradeLaunch: number | null = null;
  let clearLaunch: number | null = null;
  const partFlightCounts: Record<string, number> = {};
  const titleCounts: Record<string, number> = {};
  let failureCount = 0;
  let burstCount = 0;
  let splitCount = 0;
  let finSnapCount = 0;
  let nanCount = 0;
  let stuckCount = 0;
  const anomalyNotes: string[] = [];

  for (const p of ALL_PARTS) {
    partFlightCounts[p.id] = 0;
  }

  for (let i = 0; i < MAX_LAUNCHES_PER_CAREER; i++) {
    // Pre-launch workshop phase (after launch 0, or if affordable)
    const buyRes = tryBuyUpgrades(
      strategy,
      money,
      unlockedSet,
      loadout,
      rng,
      personality
    );
    money = buyRes.money;
    loadout = chooseBestOwnedLoadout(unlockedSet, buyRes.loadout, strategy, rng);
    if (buyRes.boughtAny && firstUpgradeLaunch === null) {
      firstUpgradeLaunch = launchCount;
    }

    // Wind scheduling rule matching GameController
    if (gameplay.dynamicEnvironment && launchCount >= C.FREE_CALM_FLIGHTS && !windIntroduced) {
      windIntroduced = true;
      currentWindSpeed = rollNewWind(rng, true);
    }
    const windSpeed = launchCount < C.FREE_CALM_FLIGHTS ? 0 : currentWindSpeed;

    // Record equipped part usage
    partFlightCounts[loadout.bottle] += 1;
    partFlightCounts[loadout.nose] += 1;
    partFlightCounts[loadout.fins] += 1;
    partFlightCounts[loadout.nozzle] += 1;
    partFlightCounts[loadout.avionics] += 1;

    const launchParams = chooseLaunchParams(
      strategy,
      loadout,
      windSpeed,
      recentBursts,
      rng
    );
    const runSeed = Math.floor(rng.next() * 0x7fffffff);
    const controlScript = makeControlScript(strategy, loadout, rng);

    const res = runHeadlessFlight(loadout, launchParams, {
      windSpeed,
      seed: runSeed,
      prevBestDistance: bestDistance,
      reachedMilestones: Array.from(reachedMilestones),
      controlScript,
    });

    // Anomaly checks
    if (res.nanDetected || !Number.isFinite(res.xFinal)) {
      nanCount += 1;
      anomalyNotes.push(`NaN at seed=${seed} launch=${i + 1}`);
    }
    if (!res.settled || res.flightTime >= 40 || res.groundTime > 3.05 || res.bounceCount > 2) {
      stuckCount += 1;
      anomalyNotes.push(
        `Stuck/Settle violation at seed=${seed} launch=${i + 1}: settled=${res.settled}, t=${res.flightTime.toFixed(2)}, gt=${res.groundTime.toFixed(2)}, b=${res.bounceCount}`
      );
    }

    // Update economy & records
    launchCount += 1;
    money += res.result.rewardBreakdown.total;
    if (res.result.isNewRecord) {
      bestDistance = res.result.xFinal;
    }
    for (const m of res.result.newMilestones) {
      reachedMilestones.add(m.id);
    }

    if (res.burstOccurred) {
      burstCount += 1;
      recentBursts += 1;
    } else {
      recentBursts = 0;
      validFlightCount += 1;
      if (
        windIntroduced &&
        validFlightCount > 0 &&
        validFlightCount % C.WIND_REROLL_INTERVAL === 0
      ) {
        currentWindSpeed = rollNewWind(rng, false);
      }
    }

    if (res.isSplit) splitCount += 1;
    if (res.finBroken) finSnapCount += 1;
    if (res.result.isFailure) failureCount += 1;

    titleCounts[res.result.title] = (titleCounts[res.result.title] ?? 0) + 1;

    if (clearLaunch === null && reachedMilestones.has('ms_tower')) {
      clearLaunch = launchCount;
      break;
    }
  }

  // Check economic deadlock: after MAX_LAUNCHES_PER_CAREER, still couldn't buy even one $20 part
  const cheapestPaid = Math.min(...ALL_PARTS.filter((p) => p.price > 0).map((p) => p.price));
  const boughtPaidCount = Array.from(unlockedSet).filter(
    (id) => (PARTS_BY_ID[id]?.price ?? 0) > 0
  ).length;
  const economicDeadlock = boughtPaidCount === 0 && money < cheapestPaid;

  return {
    strategy,
    seed,
    launches: launchCount,
    validFlights: validFlightCount,
    firstUpgradeLaunch,
    cleared550: clearLaunch !== null,
    clearLaunch,
    bestDistance,
    finalMoney: money,
    milestonesReached: Array.from(reachedMilestones),
    economicDeadlock,
    unlockedParts: Array.from(unlockedSet),
    partFlightCounts,
    titleCounts,
    failureCount,
    burstCount,
    splitCount,
    finSnapCount,
    nanCount,
    stuckCount,
    anomalyNotes,
  };
}

function aggregateStrategy(
  strategy: StrategyId,
  careers: CareerSummary[]
): StrategyAggregate {
  const n = careers.length;
  const totalLaunches = careers.reduce((a, c) => a + c.launches, 0);
  const firstUpgrades = careers
    .map((c) => c.firstUpgradeLaunch)
    .filter((v): v is number => v !== null);
  const clearLaunches = careers
    .map((c) => c.clearLaunch)
    .filter((v): v is number => v !== null);
  const bestDistances = careers.map((c) => c.bestDistance);

  const milestoneRates: Record<string, number> = {};
  for (const m of MILESTONES) {
    const cnt = careers.filter((c) => c.milestonesReached.includes(m.id)).length;
    milestoneRates[m.id] = cnt / n;
  }

  const partUnlockRates: Record<string, number> = {};
  const partFlightShare: Record<string, number> = {};
  for (const p of ALL_PARTS) {
    const unlockedCnt = careers.filter((c) => c.unlockedParts.includes(p.id)).length;
    const flightsCnt = careers.reduce((a, c) => a + (c.partFlightCounts[p.id] ?? 0), 0);
    partUnlockRates[p.id] = unlockedCnt / n;
    partFlightShare[p.id] = totalLaunches > 0 ? flightsCnt / totalLaunches : 0;
  }

  const titleDistribution: Record<string, number> = {};
  for (const c of careers) {
    for (const [title, cnt] of Object.entries(c.titleCounts)) {
      titleDistribution[title] = (titleDistribution[title] ?? 0) + cnt;
    }
  }

  return {
    strategy,
    label: STRATEGY_LABELS[strategy],
    careers: n,
    totalLaunches,
    firstUpgradeP50: percentile(firstUpgrades, 50),
    firstUpgradeP90: percentile(firstUpgrades, 90),
    firstUpgradeRate: firstUpgrades.length / n,
    clear550Rate: clearLaunches.length / n,
    clear550P50: percentile(clearLaunches, 50),
    clear550P90: percentile(clearLaunches, 90),
    bestDistanceP50: percentile(bestDistances, 50) ?? 0,
    bestDistanceP90: percentile(bestDistances, 90) ?? 0,
    deadlockRate: careers.filter((c) => c.economicDeadlock).length / n,
    failureRate:
      careers.reduce((a, c) => a + c.failureCount, 0) / Math.max(1, totalLaunches),
    burstRate:
      careers.reduce((a, c) => a + c.burstCount, 0) / Math.max(1, totalLaunches),
    splitRate:
      careers.reduce((a, c) => a + c.splitCount, 0) / Math.max(1, totalLaunches),
    finSnapRate:
      careers.reduce((a, c) => a + c.finSnapCount, 0) / Math.max(1, totalLaunches),
    milestoneRates,
    partUnlockRates,
    partFlightShare,
    titleDistribution,
    nanCount: careers.reduce((a, c) => a + c.nanCount, 0),
    stuckCount: careers.reduce((a, c) => a + c.stuckCount, 0),
  };
}

function runBalanceDiagnostics(): void {
  console.log('\n=== PART VALUE & BALANCE DIAGNOSTICS (wind=0, safe pressure) ===');

  const bench = (label: string, loadout: Loadout, angle = 45, fill = 0.35, pressure?: number) => {
    const { bottle, fins, avionics } = resolveLoadout(loadout);
    const p = pressure ?? bottle.pSafeBar;
    const res = runHeadlessFlight(
      loadout,
      { angleDeg: angle, fillRatio: fill, targetPressureBar: p },
      {
        windSpeed: 0,
        seed: 42,
        burstRoll: 0.99,
        splitRoll: 0.99,
        controlScript:
          avionics.hasPitchControl || avionics.hasStage2
            ? (s) => {
                const deployStage2 =
                  s.canDeployStage2 && !s.stageDeployed && s.vy <= 4.5 && s.vy >= -4.5;
                let pitchInput: -1 | 0 | 1 = 0;
                if (
                  !s.onGround &&
                  !s.finBroken &&
                  (s.stageDeployed || (s.airTailDone && s.vy < 2 && fins.areaWing > 0.02))
                ) {
                  const err = (6.5 * Math.PI) / 180 - s.alpha - 0.2 * s.omega;
                  if (err > 0.01) pitchInput = 1;
                  else if (err < -0.01) pitchInput = -1;
                }
                return { pitchInput, deployStage2 };
              }
            : undefined,
      }
    );
    console.log(
      `${label.padEnd(44)} | SM_dry=${res.smDry >= 0 ? '+' : ''}${res.smDry.toFixed(3)} | X=${res.xFinal
        .toFixed(1)
        .padStart(6)}m | peakQ=${String(Math.round(res.peakQ)).padStart(4)}Pa | finSnap=${String(
        res.finBroken
      ).padEnd(5)} | title=${res.result.title}`
    );
  };

  console.log('\n-- Early Game Single Upgrades (0.5L Mineral, 3.5 bar) --');
  bench('Bare starter', DEFAULT_LOADOUT);
  bench('+ nose_cardboard ($20) only', { ...DEFAULT_LOADOUT, nose: 'nose_cardboard' });
  bench('+ fins_cardboard ($20) only', { ...DEFAULT_LOADOUT, fins: 'fins_cardboard' });
  bench('+ nose_cardboard + fins_cardboard ($40)', {
    ...DEFAULT_LOADOUT,
    nose: 'nose_cardboard',
    fins: 'fins_cardboard',
  });
  bench('+ fins_cardboard + nose_foam', {
    ...DEFAULT_LOADOUT,
    nose: 'nose_foam',
    fins: 'fins_cardboard',
  });
  bench('+ fins_cardboard + nozzle_rubber', {
    ...DEFAULT_LOADOUT,
    fins: 'fins_cardboard',
    nozzle: 'nozzle_rubber',
  });

  console.log('\n-- Mid Game Bottle & Fin Synergy --');
  bench('Cola 1.5L + cardboard nose/fins + rubber', {
    bottle: 'bottle_cola',
    nose: 'nose_cardboard',
    fins: 'fins_cardboard',
    nozzle: 'nozzle_rubber',
    avionics: 'avionics_none',
  });
  bench('Cola 1.5L + cardboard fins + narrow nozzle', {
    bottle: 'bottle_cola',
    nose: 'nose_cardboard',
    fins: 'fins_cardboard',
    nozzle: 'nozzle_narrow',
    avionics: 'avionics_none',
  });
  bench('Cola 1.5L + plastic fins + rubber', {
    bottle: 'bottle_cola',
    nose: 'nose_cardboard',
    fins: 'fins_plastic',
    nozzle: 'nozzle_rubber',
    avionics: 'avionics_none',
  });
  bench('Cola 1.5L + balsa glider + rubber', {
    bottle: 'bottle_cola',
    nose: 'nose_cardboard',
    fins: 'fins_balsa_glider',
    nozzle: 'nozzle_rubber',
    avionics: 'avionics_none',
  });
  bench('Double 2.5L + plastic fins + rubber', {
    bottle: 'bottle_double',
    nose: 'nose_foam',
    fins: 'fins_plastic',
    nozzle: 'nozzle_rubber',
    avionics: 'avionics_none',
  });
  bench('Double 2.5L + balsa glider + gyro', {
    bottle: 'bottle_double',
    nose: 'nose_foam',
    fins: 'fins_balsa_glider',
    nozzle: 'nozzle_narrow',
    avionics: 'avionics_gyro',
  }, 50);

  console.log('\n-- Late Game Soda 2.2L (11 bar safe) Build Comparison --');
  bench('Soda + fairing + plastic + valve + none', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_none',
  }, 45);
  bench('Soda + fairing + plastic + valve + servo', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_servo',
  }, 45);
  bench('Soda + fairing + plastic + valve + gyro', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_gyro',
  }, 45);
  bench('Soda + fairing + balsa + narrow + gyro', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_balsa_glider',
    nozzle: 'nozzle_narrow',
    avionics: 'avionics_gyro',
  }, 50);
  bench('Soda + fairing + balsa + valve + stage2', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_balsa_glider',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_stage2',
  }, 50);
  bench('Soda + fairing + plastic + narrow + stage2', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_narrow',
    avionics: 'avionics_stage2',
  }, 50);
  bench('Soda + fairing + plastic + valve + stage2', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_stage2',
  }, 50);
  bench('Soda + foam + plastic + valve + stage2', {
    bottle: 'bottle_soda',
    nose: 'nose_foam',
    fins: 'fins_plastic',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_stage2',
  }, 50);
  bench('Soda + fairing + plastic + rubber + stage2', {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_rubber',
    avionics: 'avionics_stage2',
  }, 50);
  bench('Double + fairing + plastic + valve + stage2 (7.2b)', {
    bottle: 'bottle_double',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_stage2',
  }, 50);

  console.log('\n-- Avionics Comparison WITH Balsa Glider (Cola 1.5L / Soda 2.2L) --');
  bench('Cola + foam + balsa + narrow + none', {
    bottle: 'bottle_cola',
    nose: 'nose_foam',
    fins: 'fins_balsa_glider',
    nozzle: 'nozzle_narrow',
    avionics: 'avionics_none',
  }, 50);
  bench('Cola + foam + balsa + narrow + servo', {
    bottle: 'bottle_cola',
    nose: 'nose_foam',
    fins: 'fins_balsa_glider',
    nozzle: 'nozzle_narrow',
    avionics: 'avionics_servo',
  }, 50);
  bench('Cola + foam + balsa + narrow + gyro', {
    bottle: 'bottle_cola',
    nose: 'nose_foam',
    fins: 'fins_balsa_glider',
    nozzle: 'nozzle_narrow',
    avionics: 'avionics_gyro',
  }, 50);

  console.log('\n-- Endgame 550m Wind Sensitivity (Soda + Fairing + Plastic + Valve + Stage2 @ 11.0 bar safe) --');
  const endgame: Loadout = {
    bottle: 'bottle_soda',
    nose: 'nose_fairing',
    fins: 'fins_plastic',
    nozzle: 'nozzle_valve',
    avionics: 'avionics_stage2',
  };
  for (const w of [-3.0, -2.0, -1.0, 0.0, 1.0, 2.0, 3.0]) {
    const res = runHeadlessFlight(
      endgame,
      { angleDeg: 50, fillRatio: 0.35, targetPressureBar: 11.0 },
      {
        windSpeed: w,
        seed: 601,
        controlScript: (s) => {
          const deployStage2 =
            s.canDeployStage2 && !s.stageDeployed && s.vy <= 4.5 && s.vy >= -4.5;
          let pitchInput: -1 | 0 | 1 = 0;
          if (s.stageDeployed && !s.onGround) {
            const err = (6.5 * Math.PI) / 180 - s.alpha - 0.2 * s.omega;
            if (err > 0.01) pitchInput = 1;
            else if (err < -0.01) pitchInput = -1;
          }
          return { pitchInput, deployStage2 };
        },
      }
    );
    console.log(
      `  wind=${(w >= 0 ? '+' : '') + w.toFixed(1)} m/s | X=${res.xFinal.toFixed(1).padStart(6)}m | t=${res.flightTime.toFixed(1)}s | perfect=${res.stageDeployPerfect} | clear550=${res.xFinal >= 550}`
    );
  }
}

function main(): void {
  const startMs = Date.now();
  const strategies: StrategyId[] = ['novice', 'steady', 'gambler'];
  const allSummaries: CareerSummary[] = [];
  const aggregates: StrategyAggregate[] = [];

  for (let sIdx = 0; sIdx < strategies.length; sIdx++) {
    const strat = strategies[sIdx];
    const careers: CareerSummary[] = [];
    for (let i = 0; i < CAREERS_PER_STRATEGY; i++) {
      const seed = (sIdx + 1) * 100_000 + i * 31 + 7;
      careers.push(simulateCareer(strat, seed));
    }
    allSummaries.push(...careers);
    aggregates.push(aggregateStrategy(strat, careers));
  }

  const totalCareers = allSummaries.length;
  const totalLaunches = allSummaries.reduce((a, c) => a + c.launches, 0);
  const totalNaN = allSummaries.reduce((a, c) => a + c.nanCount, 0);
  const totalStuck = allSummaries.reduce((a, c) => a + c.stuckCount, 0);
  const totalDeadlock = allSummaries.filter((c) => c.economicDeadlock).length;

  console.log('=====================================================================');
  console.log(
    `BOTTLE ROCKET MONTE CARLO SIMULATION (${totalCareers} careers, ${totalLaunches} total flights)`
  );
  console.log(`Max launches/career: ${MAX_LAUNCHES_PER_CAREER} | Elapsed: ${((Date.now() - startMs) / 1000).toFixed(2)}s`);
  console.log('=====================================================================\n');

  console.log('--- 1. STRATEGY SUMMARY ---');
  for (const agg of aggregates) {
    console.log(`\n[${agg.label}] (${agg.careers} careers, ${agg.totalLaunches} flights)`);
    console.log(
      `  First Upgrade Launch : P50=${agg.firstUpgradeP50 ?? 'N/A'} | P90=${agg.firstUpgradeP90 ?? 'N/A'} | Rate=${(agg.firstUpgradeRate * 100).toFixed(1)}%`
    );
    console.log(
      `  550m Clear           : Rate=${(agg.clear550Rate * 100).toFixed(1)}% | P50=${agg.clear550P50 ?? 'N/A'} | P90=${agg.clear550P90 ?? 'N/A'}`
    );
    console.log(
      `  Best Distance        : P50=${agg.bestDistanceP50.toFixed(1)}m | P90=${agg.bestDistanceP90.toFixed(1)}m`
    );
    console.log(
      `  Rates                : Deadlock=${(agg.deadlockRate * 100).toFixed(2)}% | Failure=${(agg.failureRate * 100).toFixed(1)}% | Burst=${(agg.burstRate * 100).toFixed(1)}% | Split=${(agg.splitRate * 100).toFixed(1)}% | FinSnap=${(agg.finSnapRate * 100).toFixed(1)}%`
    );
    console.log(
      `  Milestones           : ${MILESTONES.map((m) => `${m.distance}m:${(agg.milestoneRates[m.id] * 100).toFixed(0)}%`).join(' | ')}`
    );
    console.log(`  Safety               : NaN=${agg.nanCount} | Stuck=${agg.stuckCount}`);
  }

  console.log('\n--- 2. 20-PART UNLOCK & FLIGHT USAGE RATES ---');
  console.log(
    'Part ID'.padEnd(20) +
      'Price'.padStart(6) +
      ' | Novice(Buy/Use)' +
      ' | Steady(Buy/Use)' +
      ' | Gambler(Buy/Use)' +
      ' | Alert'
  );
  const [nov, std, gam] = aggregates;
  const deadPartAlerts: string[] = [];
  for (const p of ALL_PARTS) {
    const fmt = (agg: StrategyAggregate) =>
      `${(agg.partUnlockRates[p.id] * 100).toFixed(0).padStart(3)}%/${(agg.partFlightShare[p.id] * 100)
        .toFixed(0)
        .padStart(3)}%`;

    let alert = '';
    if (p.price > 0) {
      const steadyBuy = std.partUnlockRates[p.id];
      const steadyUse = std.partFlightShare[p.id];
      const gamBuy = gam.partUnlockRates[p.id];
      if (steadyBuy < 0.05 && gamBuy < 0.1) {
        alert = 'DEAD/UNUSED';
        deadPartAlerts.push(`${p.id} (${p.name}, $${p.price}): steady buy ${(steadyBuy * 100).toFixed(1)}%, gambler buy ${(gamBuy * 100).toFixed(1)}%`);
      } else if (steadyUse < 0.03 && steadyBuy < 0.15) {
        alert = 'LOW-PICK (Steady)';
        deadPartAlerts.push(`${p.id} (${p.name}, $${p.price}): steady buy ${(steadyBuy * 100).toFixed(1)}%, steady use ${(steadyUse * 100).toFixed(1)}%`);
      }
    }

    console.log(
      `${p.id.padEnd(20)}${('$' + p.price).padStart(6)} |     ${fmt(nov)}    |     ${fmt(std)}    |      ${fmt(gam)}    | ${alert}`
    );
  }

  console.log('\n--- 3. TITLE DISTRIBUTION (ALL 1500 CAREERS) ---');
  const combinedTitles: Record<string, number> = {};
  for (const agg of aggregates) {
    for (const [t, cnt] of Object.entries(agg.titleDistribution)) {
      combinedTitles[t] = (combinedTitles[t] ?? 0) + cnt;
    }
  }
  const sortedTitles = Object.entries(combinedTitles).sort((a, b) => b[1] - a[1]);
  for (const [title, cnt] of sortedTitles) {
    const nCnt = nov.titleDistribution[title] ?? 0;
    const sCnt = std.titleDistribution[title] ?? 0;
    const gCnt = gam.titleDistribution[title] ?? 0;
    console.log(
      `  ${title.padEnd(16)} : ${String(cnt).padStart(5)} (${((cnt / totalLaunches) * 100)
        .toFixed(2)
        .padStart(5)}%) | Novice:${String(nCnt).padStart(5)} | Steady:${String(sCnt).padStart(5)} | Gambler:${String(gCnt).padStart(5)}`
    );
  }

  console.log('\n--- 4. ANOMALY & DEAD-PART SUMMARY ---');
  console.log(`  Total NaN/Infinity   : ${totalNaN}`);
  console.log(`  Total Stuck/Settle   : ${totalStuck}`);
  console.log(`  Economic Deadlocks   : ${totalDeadlock} / ${totalCareers} (${((totalDeadlock / totalCareers) * 100).toFixed(2)}%)`);
  if (deadPartAlerts.length > 0) {
    console.log('  Low-value / Dead Part Alerts:');
    for (const a of deadPartAlerts) console.log(`    - ${a}`);
  } else {
    console.log('  Low-value / Dead Part Alerts: None');
  }

  // Keep reference to BOTTLE_PARTS used
  void BOTTLE_PARTS.length;

  runBalanceDiagnostics();

  if (totalNaN > 0 || totalStuck > 0 || totalDeadlock > 0) {
    process.exitCode = 1;
  }
}

main();
