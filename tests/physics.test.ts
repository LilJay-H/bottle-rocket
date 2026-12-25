import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_PARTS,
  BOTTLE_PARTS,
  DEFAULT_LOADOUT,
  DISCOVERIES,
  DISTANCE_TIER_TITLES,
  DIY_BOUNDS,
  FAILURE_TITLES,
  MILESTONES,
  PARTS_BY_ID,
  PHYSICS_CONSTANTS,
  PROPELLANTS,
  WEATHER_PRESETS,
  resolveLoadout,
} from '../src/catalog';
import {
  RNG_DOMAIN_FLIGHT,
  RNG_DOMAIN_WEATHER,
  computeConservedAirTail,
  computeMassAeroMetricsInto,
  createDefaultBakedSpec,
  createMassAeroScratch,
  deriveStreamSeed,
  evaluateLoadout,
  initFlight,
  runHeadlessFlight,
  stepPhysics,
} from '../src/physics';
import {
  createAirFieldSample,
  createStandardCalmWeather,
  generateWeatherProfile,
  sampleAirField,
} from '../src/weather';
import type {
  HeadlessControlScript,
  Loadout,
  WeatherProfile,
} from '../src/types/contracts';

describe('Bottle Rocket Physics Kernel — U01..U07', () => {
  it('A and D apply opposite torques at the same flight state', () => {
    function omega(pitchInput: -1 | 0 | 1) {
      const { state } = initFlight(
        { ...DEFAULT_LOADOUT, avionics: 'avionics_stage2' },
        { angleDeg: 45, fillRatio: 0.33, targetPressureBar: 3.5 },
        { windSpeed: 0, seed: 101 }
      );
      stepPhysics(state, { pitchInput, deployStage2: false }, PHYSICS_CONSTANTS.FIXED_DT);
      return state.omega;
    }
    expect(omega(1)).toBeGreaterThan(omega(0));
    expect(omega(-1)).toBeLessThan(omega(0));
  });

  it('U01: bare starter loadout tumbles and falls short of 25m', () => {
    const evalWet = evaluateLoadout(DEFAULT_LOADOUT, 0.33);
    const evalDry = evaluateLoadout(DEFAULT_LOADOUT, 0);
    const res = runHeadlessFlight(
      DEFAULT_LOADOUT,
      { angleDeg: 45, fillRatio: 0.33, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 101 }
    );

    console.log('[U01]', {
      smWet: +evalWet.sm.toFixed(3),
      smDry: +evalDry.sm.toFixed(3),
      xFinal: +res.xFinal.toFixed(2),
      vMax: +res.peakSpeed.toFixed(2),
      qMax: +res.peakQ.toFixed(1),
      time: +res.flightTime.toFixed(2),
      rollDeg: +res.totalRollDeg.toFixed(1),
      title: res.result.title,
    });

    expect(evalWet.sm).toBeLessThan(-0.03);
    expect(evalDry.sm).toBeLessThan(-0.03);
    expect(res.totalRollDeg).toBeGreaterThanOrEqual(360);
    expect(res.xFinal).toBeLessThan(25);
  });

  it('U02: cardboard nose + fins stabilizes rocket (>35m); single cardboard fin also >25m', () => {
    const u02Loadout: Loadout = {
      ...DEFAULT_LOADOUT,
      nose: 'nose_cardboard',
      fins: 'fins_cardboard',
    };
    const evalWet = evaluateLoadout(u02Loadout, 0.35);
    const evalDry = evaluateLoadout(u02Loadout, 0);
    const res = runHeadlessFlight(
      u02Loadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 202 }
    );

    const finOnlyLoadout: Loadout = {
      ...DEFAULT_LOADOUT,
      fins: 'fins_cardboard',
    };
    const finOnlyEval = evaluateLoadout(finOnlyLoadout, 0);
    const finOnlyRes = runHeadlessFlight(
      finOnlyLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 203 }
    );

    console.log('[U02]', {
      smWet: +evalWet.sm.toFixed(3),
      smDry: +evalDry.sm.toFixed(3),
      xFinal: +res.xFinal.toFixed(2),
      vMax: +res.peakSpeed.toFixed(2),
      qMax: +res.peakQ.toFixed(1),
      time: +res.flightTime.toFixed(2),
      rollDeg: +res.totalRollDeg.toFixed(1),
      title: res.result.title,
      finOnlySmDry: +finOnlyEval.sm.toFixed(3),
      finOnlyX: +finOnlyRes.xFinal.toFixed(2),
    });

    expect(evalWet.sm).toBeGreaterThan(0.05);
    expect(evalDry.sm).toBeGreaterThan(0.05);
    expect(res.totalRollDeg).toBeLessThan(360);
    expect(res.finBroken).toBe(false);
    expect(res.xFinal).toBeGreaterThan(35);

    expect(finOnlyEval.sm).toBeGreaterThan(0.05);
    expect(finOnlyRes.xFinal).toBeGreaterThan(25);
  });

  it('U03: water ratio curve — 35% beats 4% and 75%; extremes hit dry_fart & wet_shotput', () => {
    const u02Loadout: Loadout = {
      ...DEFAULT_LOADOUT,
      nose: 'nose_cardboard',
      fins: 'fins_cardboard',
    };

    const res4 = runHeadlessFlight(
      u02Loadout,
      { angleDeg: 45, fillRatio: 0.04, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 301 }
    );
    const res35 = runHeadlessFlight(
      u02Loadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 302 }
    );
    const res75 = runHeadlessFlight(
      u02Loadout,
      { angleDeg: 45, fillRatio: 0.75, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 303 }
    );

    console.log('[U03]', {
      x4: +res4.xFinal.toFixed(2),
      title4: res4.result.title,
      x35: +res35.xFinal.toFixed(2),
      title35: res35.result.title,
      x75: +res75.xFinal.toFixed(2),
      title75: res75.result.title,
    });

    expect(res35.xFinal).toBeGreaterThan(res4.xFinal);
    expect(res35.xFinal).toBeGreaterThan(res75.xFinal);
    expect(res4.xFinal).toBeLessThan(15);
    expect(res4.result.title).toBe('放了个响屁');
    expect(res75.xFinal).toBeLessThan(15);
    expect(res75.result.title).toBe('湿重铅球');
  });

  it('U04: overpressure burst boundary — P_safe never bursts, P_burst always bursts', () => {
    for (const bottle of BOTTLE_PARTS) {
      const loadout: Loadout = { ...DEFAULT_LOADOUT, bottle: bottle.id };

      const safeRes = runHeadlessFlight(
        loadout,
        { angleDeg: 45, fillRatio: 0.35, targetPressureBar: bottle.pSafeBar },
        { windSpeed: 0, burstRoll: 0.0 }
      );
      expect(safeRes.burstOccurred).toBe(false);

      const burstRes = runHeadlessFlight(
        loadout,
        { angleDeg: 45, fillRatio: 0.35, targetPressureBar: bottle.pBurstBar },
        { windSpeed: 0, burstRoll: 0.99999 }
      );
      expect(burstRes.burstOccurred).toBe(true);
      expect(burstRes.xFinal).toBe(0);
      expect(burstRes.result.title).toBe('高压锅奇迹');
      expect(burstRes.events.some((e) => e.type === 'burst')).toBe(true);
    }
  });

  it('U05: three signature failure modes — fin_snap, bottle_split, reverse_record', () => {
    // 1. 1.5L cola bottle + cardboard fins overspeed -> fin_snap
    const finSnapLoadout: Loadout = {
      bottle: 'bottle_cola',
      nose: 'nose_cardboard',
      fins: 'fins_cardboard',
      nozzle: 'nozzle_rubber',
      avionics: 'avionics_none',
    };
    const finSnapRes = runHeadlessFlight(
      finSnapLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 6.5 },
      { windSpeed: 0, seed: 501 }
    );

    // 2. Double bottle overpressure (survives launchpad burst, splits in flight)
    const splitLoadout: Loadout = {
      bottle: 'bottle_double',
      nose: 'nose_cardboard',
      fins: 'fins_plastic',
      nozzle: 'nozzle_rubber',
      avionics: 'avionics_none',
    };
    const splitRes = runHeadlessFlight(
      splitLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 8.5 },
      { windSpeed: 0, burstRoll: 0.99, splitRoll: 0.05, splitTimeRoll: 0.4 }
    );

    // 3. Severe instability reverse flight (X < 0)
    const reverseRes = runHeadlessFlight(
      DEFAULT_LOADOUT,
      { angleDeg: 85, fillRatio: 0.35, targetPressureBar: 3.5 },
      { windSpeed: -2.5, seed: 503 }
    );

    console.log('[U05]', {
      finSnap: {
        broken: finSnapRes.finBroken,
        qMax: +finSnapRes.peakQ.toFixed(1),
        xFinal: +finSnapRes.xFinal.toFixed(2),
        title: finSnapRes.result.title,
      },
      split: {
        isSplit: splitRes.isSplit,
        xFinal: +splitRes.xFinal.toFixed(2),
        title: splitRes.result.title,
      },
      reverse: {
        xFinal: +reverseRes.xFinal.toFixed(2),
        rollDeg: +reverseRes.totalRollDeg.toFixed(1),
        title: reverseRes.result.title,
      },
    });

    expect(finSnapRes.finBroken).toBe(true);
    expect(finSnapRes.events.some((e) => e.type === 'fin_snap')).toBe(true);
    expect(finSnapRes.result.title).toBe('尾翼离家出走');

    expect(splitRes.isSplit).toBe(true);
    expect(splitRes.events.some((e) => e.type === 'bottle_split')).toBe(true);
    expect(splitRes.result.title).toBe('买一送一（物理）');

    expect(reverseRes.xFinal).toBeLessThan(0);
    expect(reverseRes.result.title).toBe('反向破纪录');
  });

  it('U06: endgame 2.2L soda pod at safe 11 bar + stage2 glide breaks 500-550m in <35s', () => {
    const endgameLoadout: Loadout = {
      bottle: 'bottle_soda',
      nose: 'nose_fairing',
      fins: 'fins_plastic',
      nozzle: 'nozzle_valve',
      avionics: 'avionics_stage2',
    };

    // Autopilot: wait until apex (|vy| <= 4.5) to trigger Perfect Deploy,
    // then hold optimal glide AoA (~5 deg) with derivative damping (no stall)
    const glideScript: HeadlessControlScript = (s) => {
      const deployStage2 =
        s.canDeployStage2 && !s.stageDeployed && s.vy <= 4.5 && s.vy >= -4.5;

      let pitchInput: -1 | 0 | 1 = 0;
      if (s.stageDeployed && !s.onGround) {
        const targetAlphaRad = (6.5 * Math.PI) / 180;
        const err = targetAlphaRad - s.alpha - 0.2 * s.omega;
        if (err > 0.01) pitchInput = 1;
        else if (err < -0.01) pitchInput = -1;
      }
      return { pitchInput, deployStage2 };
    };

    const res = runHeadlessFlight(
      endgameLoadout,
      { angleDeg: 50, fillRatio: 0.35, targetPressureBar: 11.0 },
      { windSpeed: 0, seed: 601, controlScript: glideScript }
    );

    console.log('[U06]', {
      smInitial: +res.smInitial.toFixed(3),
      smDry: +res.smDry.toFixed(3),
      xFinal: +res.xFinal.toFixed(2),
      peakAlt: +res.peakAltitude.toFixed(2),
      vMax: +res.peakSpeed.toFixed(2),
      qMax: +res.peakQ.toFixed(1),
      time: +res.flightTime.toFixed(2),
      stageDeployed: res.stageDeployed,
      perfect: res.stageDeployPerfect,
      finBroken: res.finBroken,
      title: res.result.title,
    });

    expect(res.burstOccurred).toBe(false);
    expect(res.finBroken).toBe(false);
    expect(res.stageDeployed).toBe(true);
    expect(res.stageDeployPerfect).toBe(true);
    expect(res.xFinal).toBeGreaterThanOrEqual(500);
    expect(res.flightTime).toBeLessThan(35);
    expect(res.result.isFailure).toBe(false);
  });

  it('U07: extreme matrix stress test — zero NaN, bounds, bounces<=2, settle<=3s, total<40s', () => {
    const sampleLoadouts: Loadout[] = [
      DEFAULT_LOADOUT,
      {
        bottle: 'bottle_cola',
        nose: 'nose_foam',
        fins: 'fins_cardboard',
        nozzle: 'nozzle_narrow',
        avionics: 'avionics_servo',
      },
      {
        bottle: 'bottle_double',
        nose: 'nose_fairing',
        fins: 'fins_balsa_glider',
        nozzle: 'nozzle_rubber',
        avionics: 'avionics_gyro',
      },
      {
        bottle: 'bottle_soda',
        nose: 'nose_fairing',
        fins: 'fins_plastic',
        nozzle: 'nozzle_valve',
        avionics: 'avionics_stage2',
      },
    ];

    const fills = [0, 0.05, 0.35, 0.8];
    const angles = [15, 85];
    const winds = [-3, 0, 3];

    let totalRuns = 0;
    let worstTime = 0;
    let worstGroundTime = 0;
    let maxBounces = 0;
    let minXSeen = 0;

    for (const loadout of sampleLoadouts) {
      const bottle = BOTTLE_PARTS.find((b) => b.id === loadout.bottle)!;
      const pressures = [1.0, bottle.pSafeBar, bottle.pBurstBar];

      for (const fillRatio of fills) {
        for (const angleDeg of angles) {
          for (const targetPressureBar of pressures) {
            for (const windSpeed of winds) {
              const res = runHeadlessFlight(
                loadout,
                { angleDeg, fillRatio, targetPressureBar },
                {
                  windSpeed,
                  seed: 7000 + totalRuns,
                  controlScript:
                    loadout.avionics === 'avionics_stage2'
                      ? (s) => ({
                          pitchInput: s.stageDeployed ? 1 : 0,
                          deployStage2: s.canDeployStage2 && s.vy <= 4,
                        })
                      : undefined,
                }
              );

              totalRuns += 1;
              worstTime = Math.max(worstTime, res.flightTime);
              worstGroundTime = Math.max(worstGroundTime, res.groundTime);
              maxBounces = Math.max(maxBounces, res.bounceCount);
              minXSeen = Math.min(minXSeen, res.minX);

              expect(res.nanDetected).toBe(false);
              expect(Number.isFinite(res.xFinal)).toBe(true);
              expect(res.minX).toBeGreaterThanOrEqual(-15.0 - 1e-6);
              expect(res.minY).toBeGreaterThanOrEqual(-1e-6);
              expect(res.bounceCount).toBeLessThanOrEqual(2);
              expect(res.groundTime).toBeLessThanOrEqual(3.05);
              expect(res.settled).toBe(true);
              expect(res.flightTime).toBeLessThan(40);
            }
          }
        }
      }
    }

    // Extra shallow tailwind landing test (glider + +3 m/s tailwind)
    const shallowRes = runHeadlessFlight(
      {
        bottle: 'bottle_soda',
        nose: 'nose_fairing',
        fins: 'fins_balsa_glider',
        nozzle: 'nozzle_narrow',
        avionics: 'avionics_stage2',
      },
      { angleDeg: 18, fillRatio: 0.35, targetPressureBar: 9.0 },
      {
        windSpeed: 3.0,
        seed: 7999,
        controlScript: (s) => ({
          pitchInput: 0,
          deployStage2: s.canDeployStage2,
        }),
      }
    );
    expect(shallowRes.nanDetected).toBe(false);
    expect(shallowRes.bounceCount).toBeLessThanOrEqual(2);
    expect(shallowRes.groundTime).toBeLessThanOrEqual(3.05);
    expect(shallowRes.settled).toBe(true);
    expect(shallowRes.flightTime).toBeLessThan(40);

    console.log('[U07]', {
      totalRuns: totalRuns + 1,
      worstTime: +worstTime.toFixed(2),
      worstGroundTime: +worstGroundTime.toFixed(2),
      maxBounces,
      minXSeen: +minXSeen.toFixed(2),
    });
  });

  it('extra physical checks: 0% dry hop (2~5m) and fragile foam nose crumple on steep impact', () => {
    const dryRes = runHeadlessFlight(
      { ...DEFAULT_LOADOUT, nose: 'nose_cardboard', fins: 'fins_cardboard' },
      { angleDeg: 45, fillRatio: 0, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 801 }
    );
    expect(dryRes.xFinal).toBeGreaterThanOrEqual(1.5);
    expect(dryRes.xFinal).toBeLessThanOrEqual(6.5);
    expect(dryRes.result.title).toBe('放了个响屁');

    const foamBuryRes = runHeadlessFlight(
      {
        bottle: 'bottle_cola',
        nose: 'nose_foam',
        fins: 'fins_plastic',
        nozzle: 'nozzle_rubber',
        avionics: 'avionics_none',
      },
      { angleDeg: 72, fillRatio: 0.35, targetPressureBar: 6.5 },
      { windSpeed: 0, seed: 802 }
    );
    expect(foamBuryRes.noseCrumpled).toBe(true);
    expect(foamBuryRes.events.some((e) => e.type === 'nose_crumple')).toBe(true);
  });

  it('M1.5 P1-2 regression: endgame safe 11 bar clears 550m even in -1.5 m/s headwind (<35s)', () => {
    const endgameLoadout: Loadout = {
      bottle: 'bottle_soda',
      nose: 'nose_fairing',
      fins: 'fins_plastic',
      nozzle: 'nozzle_valve',
      avionics: 'avionics_stage2',
    };

    const glideScript: HeadlessControlScript = (s) => {
      const deployStage2 =
        s.canDeployStage2 && !s.stageDeployed && s.vy <= 4.5 && s.vy >= -4.5;
      let pitchInput: -1 | 0 | 1 = 0;
      if (s.stageDeployed && !s.onGround) {
        const targetAlphaRad = (6.5 * Math.PI) / 180;
        const err = targetAlphaRad - s.alpha - 0.2 * s.omega;
        if (err > 0.01) pitchInput = 1;
        else if (err < -0.01) pitchInput = -1;
      }
      return { pitchInput, deployStage2 };
    };

    const resHeadwind = runHeadlessFlight(
      endgameLoadout,
      { angleDeg: 50, fillRatio: 0.35, targetPressureBar: 11.0 },
      { windSpeed: -1.5, seed: 601, controlScript: glideScript }
    );

    console.log('[P1-2 headwind -1.5 m/s]', {
      xFinal: +resHeadwind.xFinal.toFixed(2),
      time: +resHeadwind.flightTime.toFixed(2),
      perfect: resHeadwind.stageDeployPerfect,
      finBroken: resHeadwind.finBroken,
      title: resHeadwind.result.title,
    });

    expect(resHeadwind.burstOccurred).toBe(false);
    expect(resHeadwind.finBroken).toBe(false);
    expect(resHeadwind.stageDeployed).toBe(true);
    expect(resHeadwind.stageDeployPerfect).toBe(true);
    expect(resHeadwind.xFinal).toBeGreaterThan(550);
    expect(resHeadwind.flightTime).toBeLessThan(35);
    expect(resHeadwind.result.isFailure).toBe(false);
  });

  it('M1.5 P1-3 regression: avionics_gyro clearly outperforms avionics_servo & nozzle_narrow boosts smooth efficiency', () => {
    const gliderCtrl: HeadlessControlScript = (s) => {
      let pitchInput: -1 | 0 | 1 = 0;
      if (!s.onGround && !s.finBroken && s.airTailDone && s.vy < 2) {
        const err = (6.5 * Math.PI) / 180 - s.alpha - 0.2 * s.omega;
        if (err > 0.01) pitchInput = 1;
        else if (err < -0.01) pitchInput = -1;
      }
      return { pitchInput, deployStage2: false };
    };

    // 1. Glider build: gyro ($135, 24g) vs servo ($70, 24g)
    const baseGlider: Loadout = {
      bottle: 'bottle_cola',
      nose: 'nose_foam',
      fins: 'fins_balsa_glider',
      nozzle: 'nozzle_narrow',
      avionics: 'avionics_servo',
    };
    const servoGlider = runHeadlessFlight(
      baseGlider,
      { angleDeg: 50, fillRatio: 0.35, targetPressureBar: 6.5 },
      { windSpeed: 0, seed: 42, controlScript: gliderCtrl }
    );
    const gyroGlider = runHeadlessFlight(
      { ...baseGlider, avionics: 'avionics_gyro' },
      { angleDeg: 50, fillRatio: 0.35, targetPressureBar: 6.5 },
      { windSpeed: 0, seed: 42, controlScript: gliderCtrl }
    );

    // 2. Non-glider high-power build: gyro active trim drag reduction beats servo
    const sodaServo = runHeadlessFlight(
      {
        bottle: 'bottle_soda',
        nose: 'nose_fairing',
        fins: 'fins_plastic',
        nozzle: 'nozzle_valve',
        avionics: 'avionics_servo',
      },
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 11.0 },
      { windSpeed: 0, seed: 42 }
    );
    const sodaGyro = runHeadlessFlight(
      {
        bottle: 'bottle_soda',
        nose: 'nose_fairing',
        fins: 'fins_plastic',
        nozzle: 'nozzle_valve',
        avionics: 'avionics_gyro',
      },
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 11.0 },
      { windSpeed: 0, seed: 42 }
    );

    // 3. nozzle_narrow ($70) beats nozzle_rubber ($35) on glider efficiency with lower peak Q on Cola
    const rubberGlider = runHeadlessFlight(
      { ...baseGlider, nozzle: 'nozzle_rubber', avionics: 'avionics_servo' },
      { angleDeg: 50, fillRatio: 0.35, targetPressureBar: 6.5 },
      { windSpeed: 0, seed: 42, controlScript: gliderCtrl }
    );
    const colaCardboardRubber = runHeadlessFlight(
      {
        bottle: 'bottle_cola',
        nose: 'nose_cardboard',
        fins: 'fins_cardboard',
        nozzle: 'nozzle_rubber',
        avionics: 'avionics_none',
      },
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 6.5 },
      { windSpeed: 0, seed: 42 }
    );
    const colaCardboardNarrow = runHeadlessFlight(
      {
        bottle: 'bottle_cola',
        nose: 'nose_cardboard',
        fins: 'fins_cardboard',
        nozzle: 'nozzle_narrow',
        avionics: 'avionics_none',
      },
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 6.5 },
      { windSpeed: 0, seed: 42 }
    );

    console.log('[P1-3 gyro & narrow]', {
      servoGliderX: +servoGlider.xFinal.toFixed(1),
      gyroGliderX: +gyroGlider.xFinal.toFixed(1),
      sodaServoX: +sodaServo.xFinal.toFixed(1),
      sodaGyroX: +sodaGyro.xFinal.toFixed(1),
      rubberGliderX: +rubberGlider.xFinal.toFixed(1),
      narrowGliderX: +servoGlider.xFinal.toFixed(1),
      rubberPeakQ: Math.round(colaCardboardRubber.peakQ),
      narrowPeakQ: Math.round(colaCardboardNarrow.peakQ),
    });

    expect(PARTS_BY_ID.avionics_gyro.mass).toBeCloseTo(0.024, 4);
    expect(PARTS_BY_ID.avionics_gyro.price).toBe(135);
    expect(PARTS_BY_ID.nozzle_narrow.price).toBe(70);

    expect(gyroGlider.finBroken).toBe(false);
    expect(gyroGlider.flightTime).toBeLessThan(35);
    expect(gyroGlider.xFinal).toBeGreaterThan(servoGlider.xFinal + 25);
    expect(sodaGyro.xFinal).toBeGreaterThan(sodaServo.xFinal);

    expect(servoGlider.xFinal).toBeGreaterThan(rubberGlider.xFinal + 5);
    expect(colaCardboardNarrow.peakQ).toBeLessThan(colaCardboardRubber.peakQ);
  });

  it('M1.5 P2-1 regression: dual $20 (nose_cardboard 18g + fins_cardboard) clearly beats either single $20 part', () => {
    const noseOnly = runHeadlessFlight(
      { ...DEFAULT_LOADOUT, nose: 'nose_cardboard' },
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 202 }
    );
    const finsOnly = runHeadlessFlight(
      { ...DEFAULT_LOADOUT, fins: 'fins_cardboard' },
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 202 }
    );
    const dual = runHeadlessFlight(
      { ...DEFAULT_LOADOUT, nose: 'nose_cardboard', fins: 'fins_cardboard' },
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 3.5 },
      { windSpeed: 0, seed: 202 }
    );

    console.log('[P2-1 dual $20]', {
      noseOnlyX: +noseOnly.xFinal.toFixed(2),
      finsOnlyX: +finsOnly.xFinal.toFixed(2),
      dualX: +dual.xFinal.toFixed(2),
    });

    expect(PARTS_BY_ID.nose_cardboard.mass).toBeCloseTo(0.018, 4);
    expect(dual.xFinal).toBeGreaterThan(noseOnly.xFinal + 8);
    expect(dual.xFinal).toBeGreaterThan(finsOnly.xFinal + 2);
  });

  it('M1.5 P2-2 & P2-3 regression: pure JSON catalogs load cleanly and descriptions match values', () => {
    const catalogDir = join(process.cwd(), 'src', 'catalog');
    const rawConstants = JSON.parse(
      readFileSync(join(catalogDir, 'constants.json'), 'utf-8')
    );
    const rawParts = JSON.parse(
      readFileSync(join(catalogDir, 'parts.json'), 'utf-8')
    );
    const rawMilestones = JSON.parse(
      readFileSync(join(catalogDir, 'milestones.json'), 'utf-8')
    );
    const rawTitles = JSON.parse(
      readFileSync(join(catalogDir, 'titles.json'), 'utf-8')
    );

    expect(PHYSICS_CONSTANTS.PHYSICS_HZ).toBe(rawConstants.PHYSICS_HZ);
    expect(PHYSICS_CONSTANTS.FIXED_DT).toBeCloseTo(1 / rawConstants.PHYSICS_HZ, 12);
    expect(ALL_PARTS.length).toBe(20);
    expect(
      rawParts.bottles.length +
        rawParts.noses.length +
        rawParts.fins.length +
        rawParts.nozzles.length +
        rawParts.avionics.length
    ).toBe(20);
    expect(MILESTONES.length).toBe(6);
    expect(rawMilestones.length).toBe(6);
    expect(Object.keys(FAILURE_TITLES).length).toBe(7);
    expect(Object.keys(rawTitles.failureTitles).length).toBe(7);
    expect(DISTANCE_TIER_TITLES.length).toBe(7);
    expect(PARTS_BY_ID.fins_none.slot === 'fins' && PARTS_BY_ID.fins_none.qBreak).toBe(
      Number.POSITIVE_INFINITY
    );

    // P2-2 copy alignment checks
    expect(PARTS_BY_ID.fins_cardboard.description).toContain('260 Pa');
    expect(PARTS_BY_ID.fins_cardboard.description).not.toContain('380 Pa');
    expect(PARTS_BY_ID.nozzle_valve.description).toContain('+20%');
    expect(PARTS_BY_ID.nozzle_valve.description).not.toContain('+12%');
    expect(PARTS_BY_ID.nose_cardboard.description).toContain('18g');
    expect(PARTS_BY_ID.avionics_gyro.description).toContain('24g');
  });
});

describe('Bottle Rocket v1.5 Slice 0 & Slice 1 — Base Fixes & Weather (U11..U14)', () => {
  it('Slice 0: v1.5 JSON catalogs, AIR_TAIL_TAU area conservation, Zero-GC scratch & RNG isolation', () => {
    // 1. Validate new pure JSON catalogs
    expect(PROPELLANTS.length).toBe(5);
    expect(WEATHER_PRESETS.phases.clear_hot.weight).toBeCloseTo(0.45, 6);
    expect(WEATHER_PRESETS.phases.cloudy_shear.weight).toBeCloseTo(0.3, 6);
    expect(WEATHER_PRESETS.phases.drizzle.weight).toBeCloseTo(0.25, 6);
    expect(WEATHER_PRESETS.phases.drizzle.unlockHwmM).toBe(60);
    expect(DIY_BOUNDS.nozzleBore.optionsMm).toEqual([6, 8, 10, 12, 14]);
    expect(DIY_BOUNDS.tape.wrapLevels).toEqual([0, 1, 2]);
    expect(DIY_BOUNDS.fin.scaleOptions).toEqual([0.75, 1.0, 1.25]);
    expect(DIY_BOUNDS.launchRail.optionsM).toEqual([0.15, 0.7]);
    expect(DISCOVERIES.length).toBeGreaterThanOrEqual(15);

    const t1Sum = DISCOVERIES.filter((d) => d.tier === 'T1').reduce((a, d) => a + d.reward, 0);
    const t2Sum = DISCOVERIES.filter((d) => d.tier === 'T2').reduce((a, d) => a + d.reward, 0);
    const t3Sum = DISCOVERIES.filter((d) => d.tier === 'T3').reduce((a, d) => a + d.reward, 0);
    const wSum = DISCOVERIES.filter((d) => d.tier === 'weather').reduce((a, d) => a + d.reward, 0);
    expect(t1Sum).toBe(65);
    expect(t2Sum).toBe(150);
    expect(t3Sum).toBe(180);
    expect(wSum).toBe(90);

    // Every part has valid material & nozzles have bore bounds
    for (const part of ALL_PARTS) {
      expect(part.material).toBeTruthy();
      if (part.slot === 'nozzle') {
        expect(part.boreMinMm).toBeGreaterThan(0);
        expect(part.boreMaxMm).toBeGreaterThanOrEqual(part.boreMinMm!);
      }
    }

    // 2. AIR_TAIL_TAU area conservation check
    const area10 = Math.PI * 0.005 * 0.005;
    const tail10 = computeConservedAirTail(area10);
    expect(tail10.tauSec).toBeCloseTo(0.03, 9);
    expect(tail10.durationSec).toBeCloseTo(0.06, 9);

    const area6 = Math.PI * 0.003 * 0.003;
    const area14 = Math.PI * 0.007 * 0.007;
    const tail6 = computeConservedAirTail(area6);
    const tail14 = computeConservedAirTail(area14);
    // Impulse integral is proportional to nozzleArea * tauSec
    expect(area6 * tail6.tauSec).toBeCloseTo(area10 * tail10.tauSec, 10);
    expect(area14 * tail14.tauSec).toBeCloseTo(area10 * tail10.tauSec, 10);
    expect(tail14.tauSec).toBeLessThan(tail10.tauSec);
    expect(tail6.tauSec).toBeGreaterThan(tail10.tauSec);

    // 3. Zero-GC in-place scratch checks
    const resolved = resolveLoadout(DEFAULT_LOADOUT);
    const spec = createDefaultBakedSpec(DEFAULT_LOADOUT, resolved);
    const scratch = createMassAeroScratch();
    const returnedScratch = computeMassAeroMetricsInto(spec, 0.15, 0, false, false, false, scratch);
    expect(returnedScratch).toBe(scratch);

    const calm = createStandardCalmWeather(0);
    const airOut = createAirFieldSample();
    const returnedAir = sampleAirField(calm, 10, 20, 1.5, airOut);
    expect(returnedAir).toBe(airOut);
    expect(airOut.wx).toBe(0);
    expect(airOut.wy).toBe(0);

    // 4. Multi-stream PRNG isolation
    const wSeed1 = deriveStreamSeed(42, RNG_DOMAIN_WEATHER, 1);
    const wSeed1Again = deriveStreamSeed(42, RNG_DOMAIN_WEATHER, 1);
    const fSeed1 = deriveStreamSeed(42, RNG_DOMAIN_FLIGHT, 1);
    const wSeed2 = deriveStreamSeed(42, RNG_DOMAIN_WEATHER, 2);
    expect(wSeed1).toBe(wSeed1Again);
    expect(wSeed1).not.toBe(fSeed1);
    expect(wSeed1).not.toBe(wSeed2);
  });

  it('U11: layered wind shear, quasi-periodic gusts, and extended rail anti-crosswind', () => {
    const colaLoadout: Loadout = {
      bottle: 'bottle_cola',
      nose: 'nose_cardboard',
      fins: 'fins_plastic',
      nozzle: 'nozzle_rubber',
      avionics: 'avionics_none',
    };

    // Positive shear: ground headwind -2.0 m/s, upper tailwind +3.5 m/s
    const shearUpWeather = generateWeatherProfile(1101, 1, 100, {
      kind: 'cloudy_shear',
      windGroundMs: -2.0,
      windUpperMs: 3.5,
      gustAmpMs: 0,
      tempC: 15,
      pAmbHpa: 1013.25,
    });

    const lowAngle = runHeadlessFlight(
      colaLoadout,
      { angleDeg: 30, fillRatio: 0.35, targetPressureBar: 6.5 },
      { weather: shearUpWeather, seed: 1101 }
    );
    const midHighAngle = runHeadlessFlight(
      colaLoadout,
      { angleDeg: 46, fillRatio: 0.35, targetPressureBar: 6.5 },
      { weather: shearUpWeather, seed: 1101 }
    );

    // Verify air field shear gradient & smooth bounded gusts
    const gustWeather = generateWeatherProfile(1102, 1, 100, {
      kind: 'cloudy_shear',
      windGroundMs: -2.0,
      windUpperMs: 3.5,
      gustAmpMs: 1.2,
    });
    const sample = createAirFieldSample();
    sampleAirField(shearUpWeather, 0, 0, 0, sample);
    const wx0 = sample.wx;
    sampleAirField(shearUpWeather, 0, 20, 0, sample);
    const wx20 = sample.wx;
    sampleAirField(shearUpWeather, 0, 45, 0, sample);
    const wx45 = sample.wx;

    sampleAirField(gustWeather, 0, 25, 0, sample);
    const g0 = sample.wx;
    sampleAirField(gustWeather, 0, 25, 3.2, sample);
    const g1 = sample.wx;

    // Extended launch rail (0.70m) vs stub (0.15m) in strong headwind (-3.0 m/s)
    const crosswindWeather = generateWeatherProfile(1103, 1, 100, {
      kind: 'cloudy_shear',
      windGroundMs: -3.0,
      windUpperMs: -3.0,
      gustAmpMs: 0,
      tempC: 15,
      pAmbHpa: 1013.25,
    });
    const starterStable: Loadout = {
      ...DEFAULT_LOADOUT,
      nose: 'nose_cardboard',
      fins: 'fins_cardboard',
    };
    const shortRail = runHeadlessFlight(
      starterStable,
      { angleDeg: 55, fillRatio: 0.4, targetPressureBar: 3.5 },
      { weather: crosswindWeather, diy: { launchRailLengthM: 0.15 }, seed: 1103 }
    );
    const longRail = runHeadlessFlight(
      starterStable,
      { angleDeg: 55, fillRatio: 0.4, targetPressureBar: 3.5 },
      { weather: crosswindWeather, diy: { launchRailLengthM: 0.7 }, seed: 1103 }
    );

    console.log('[U11]', {
      wx0: +wx0.toFixed(2),
      wx20: +wx20.toFixed(2),
      wx45: +wx45.toFixed(2),
      lowAngle30X: +lowAngle.xFinal.toFixed(2),
      midHigh46X: +midHighAngle.xFinal.toFixed(2),
      shortRailEarlyAlphaDeg: +(shortRail.maxEarlyAlphaDeg ?? 0).toFixed(2),
      longRailEarlyAlphaDeg: +(longRail.maxEarlyAlphaDeg ?? 0).toFixed(2),
    });

    expect(wx0).toBeCloseTo(-2.0, 5);
    expect(wx20).toBeGreaterThan(wx0);
    expect(wx20).toBeLessThan(wx45);
    expect(wx45).toBeCloseTo(3.5, 5);
    expect(g0).not.toBeCloseTo(g1, 3);
    expect(midHighAngle.xFinal).toBeGreaterThan(lowAngle.xFinal + 4);
    expect(longRail.maxEarlyAlphaDeg!).toBeLessThan(shortRail.maxEarlyAlphaDeg!);
  });

  it('U12: air density from temp/pressure & thermal red-zone pressure shift', () => {
    const colaLoadout: Loadout = {
      bottle: 'bottle_cola',
      nose: 'nose_cardboard',
      fins: 'fins_plastic',
      nozzle: 'nozzle_rubber',
      avionics: 'avionics_none',
    };

    const coldHigh = generateWeatherProfile(1201, 0, 100, {
      tempC: 0,
      pAmbHpa: 1030,
      windGroundMs: 0,
      windUpperMs: 0,
      gustAmpMs: 0,
    });
    const stdCalm = createStandardCalmWeather(0);
    const hotLow = generateWeatherProfile(1201, 0, 100, {
      tempC: 38,
      pAmbHpa: 985,
      windGroundMs: 0,
      windUpperMs: 0,
      gustAmpMs: 0,
    });

    // Launch at 6.0 bar (safely below 6.5 - 0.35 = 6.15 bar) to compare pure aero density
    const resCold = runHeadlessFlight(
      colaLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 6.0 },
      { weather: coldHigh, seed: 1201 }
    );
    const resStd = runHeadlessFlight(
      colaLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 6.0 },
      { weather: stdCalm, seed: 1201 }
    );
    const resHot = runHeadlessFlight(
      colaLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 6.0 },
      { weather: hotLow, seed: 1201 }
    );

    // At 38°C, nominal 6.5 bar now falls inside the shifted red zone -> burstRoll: 0 bursts!
    const hotRedZoneBurst = runHeadlessFlight(
      colaLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 6.5 },
      { weather: hotLow, seed: 1202, burstRoll: 0.0 }
    );

    // In drizzle (pSafeMult = 1.08), effective safe pressure rises above nominal pSafeBar
    const drizzleWeather = generateWeatherProfile(1203, 1, 100, {
      kind: 'drizzle',
      tempC: 8,
      pAmbHpa: 1020,
      windGroundMs: 0,
      windUpperMs: 0,
      gustAmpMs: 0,
    });
    const drizzleEval = evaluateLoadout(colaLoadout, 0, drizzleWeather);

    console.log('[U12]', {
      rhoCold: +coldHigh.rhoAir.toFixed(4),
      rhoStd: +stdCalm.rhoAir.toFixed(4),
      rhoHot: +hotLow.rhoAir.toFixed(4),
      qCold: +resCold.peakQ.toFixed(1),
      qStd: +resStd.peakQ.toFixed(1),
      qHot: +resHot.peakQ.toFixed(1),
      xCold: +resCold.xFinal.toFixed(2),
      xStd: +resStd.xFinal.toFixed(2),
      xHot: +resHot.xFinal.toFixed(2),
      hotPSafeEff: +(resHot.pSafeEffBar ?? 0).toFixed(2),
      drizzlePSafeEff: +drizzleEval.pSafeBar.toFixed(2),
    });

    expect(coldHigh.rhoAir).toBeGreaterThan(stdCalm.rhoAir);
    expect(stdCalm.rhoAir).toBeGreaterThan(hotLow.rhoAir);
    expect(stdCalm.rhoAir).toBe(1.225);

    expect(resCold.peakQ).toBeGreaterThan(resStd.peakQ);
    expect(resStd.peakQ).toBeGreaterThan(resHot.peakQ);
    expect(resHot.xFinal).toBeGreaterThan(resStd.xFinal);
    expect(resStd.xFinal).toBeGreaterThan(resCold.xFinal);

    expect(resHot.pSafeEffBar!).toBeLessThan(6.5);
    expect(hotRedZoneBurst.burstOccurred).toBe(true);
    expect(drizzleEval.pSafeBar).toBeGreaterThan(6.5);
  });

  it('U13: drizzle paper wetting degrades qBreakEff -> fin_snap; waterproofTape saves fins; plastic immune', () => {
    const paperLoadout: Loadout = {
      bottle: 'bottle_cola',
      nose: 'nose_cardboard',
      fins: 'fins_cardboard',
      nozzle: 'nozzle_narrow',
      avionics: 'avionics_none',
    };
    const plasticLoadout: Loadout = {
      ...paperLoadout,
      nose: 'nose_fairing',
      fins: 'fins_plastic',
    };

    const dryCalm = createStandardCalmWeather(0);
    const drizzleWeather = generateWeatherProfile(1301, 1, 100, {
      kind: 'drizzle',
      tempC: 10,
      pAmbHpa: 1013.25,
      windGroundMs: 0,
      windUpperMs: 0,
      gustAmpMs: 0,
      padWetnessInit: 0.45,
      rainRatePerSec: 0.06,
    });

    // Moderate pressure (4.8 bar): dry cardboard survives (qLat < 260 Pa),
    // but in drizzle wetting drops qBreakEff below qLat and snaps!
    const dryPaper = runHeadlessFlight(
      paperLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 4.8 },
      { weather: dryCalm, seed: 1301 }
    );
    const wetPaper = runHeadlessFlight(
      paperLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 4.8 },
      { weather: drizzleWeather, seed: 1301 }
    );
    const waterproofPaper = runHeadlessFlight(
      paperLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 4.8 },
      { weather: drizzleWeather, diy: { waterproofTape: true }, seed: 1301 }
    );
    const wetPlastic = runHeadlessFlight(
      plasticLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 4.8 },
      { weather: drizzleWeather, seed: 1301 }
    );

    console.log('[U13]', {
      dryPaper: { finBroken: dryPaper.finBroken, peakQ: +dryPaper.peakQ.toFixed(1), x: +dryPaper.xFinal.toFixed(2) },
      wetPaper: {
        finBroken: wetPaper.finBroken,
        maxWetness: +(wetPaper.maxWetness ?? 0).toFixed(3),
        warned: wetPaper.events.some((e) => e.type === 'paper_wet_warning'),
        x: +wetPaper.xFinal.toFixed(2),
      },
      waterproofPaper: {
        finBroken: waterproofPaper.finBroken,
        maxWetness: +(waterproofPaper.maxWetness ?? 0).toFixed(3),
        x: +waterproofPaper.xFinal.toFixed(2),
      },
      wetPlastic: {
        finBroken: wetPlastic.finBroken,
        maxWetness: +(wetPlastic.maxWetness ?? 0).toFixed(3),
        x: +wetPlastic.xFinal.toFixed(2),
      },
    });

    expect(dryPaper.finBroken).toBe(false);
    expect(wetPaper.maxWetness!).toBeGreaterThan(0.45);
    expect(wetPaper.events.some((e) => e.type === 'paper_wet_warning')).toBe(true);
    expect(wetPaper.finBroken).toBe(true);

    // Initial permeability and whole-flight peak reduction are distinct requirements.
    const { state: wetInit } = initFlight(
      paperLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 4.8 },
      { weather: drizzleWeather, seed: 1301 }
    );
    const { state: wpInit } = initFlight(
      paperLoadout,
      { angleDeg: 45, fillRatio: 0.35, targetPressureBar: 4.8 },
      { weather: drizzleWeather, diy: { waterproofTape: true }, seed: 1301 }
    );
    expect(wpInit.wetness).toBeCloseTo(wetInit.wetness * 0.15, 6);
    const initialStrength = wetInit.aeroScratch.qBreakEff;
    for (let i = 0; i < 12; i++) {
      stepPhysics(wetInit, { pitchInput: 0, deployStage2: false }, PHYSICS_CONSTANTS.FIXED_DT);
    }
    expect(wetInit.wetness).toBeGreaterThan(0.45);
    expect(wetInit.aeroScratch.qBreakEff).toBeLessThan(initialStrength);
    const reduction = 1 - waterproofPaper.maxWetness! / wetPaper.maxWetness!;
    console.log('[U13 peak]', wetPaper.maxWetness, waterproofPaper.maxWetness, reduction);
    expect(reduction).toBeGreaterThanOrEqual(0.8);
    expect(waterproofPaper.finBroken).toBe(false);
    expect(waterproofPaper.xFinal).toBeGreaterThan(wetPaper.xFinal + 10);

    // Plastic is 100% immune to rain wetting
    expect(wetPlastic.maxWetness).toBe(0);
    expect(wetPlastic.finBroken).toBe(false);
    expect(wetPlastic.events.some((e) => e.type === 'paper_wet_warning')).toBe(false);
  });

  it('U14: thermal updraft lift, inversion lid anti-perpetual-motion & <55s convergence + perf check', () => {
    const gliderLoadout: Loadout = {
      bottle: 'bottle_cola',
      nose: 'nose_foam',
      fins: 'fins_balsa_glider',
      nozzle: 'nozzle_narrow',
      avionics: 'avionics_servo',
    };

    const glideCtrl: HeadlessControlScript = (s) => {
      let pitchInput: -1 | 0 | 1 = 0;
      if (!s.onGround && !s.finBroken && s.airTailDone && s.vy < 3) {
        const err = (6.5 * Math.PI) / 180 - s.alpha - 0.2 * s.omega;
        if (err > 0.01) pitchInput = 1;
        else if (err < -0.01) pitchInput = -1;
      }
      return { pitchInput, deployStage2: false };
    };

    const noThermalClear = generateWeatherProfile(1401, 1, 100, {
      kind: 'clear_hot',
      tempC: 30,
      pAmbHpa: 1005,
      windGroundMs: 0,
      windUpperMs: 0,
      gustAmpMs: 0,
      thermals: [],
    });

    const withThermalClear: WeatherProfile = generateWeatherProfile(1401, 1, 100, {
      kind: 'clear_hot',
      tempC: 30,
      pAmbHpa: 1005,
      windGroundMs: 0,
      windUpperMs: 0,
      gustAmpMs: 0,
      thermals: [
        {
          xCenterM: 105,
          sigmaM: 22,
          strengthMs: 3.8,
          yCapM: 95,
          phaseRad: 0,
          freqRadS: 0.35,
        },
      ],
    });

    const resNoTh = runHeadlessFlight(
      gliderLoadout,
      { angleDeg: 48, fillRatio: 0.35, targetPressureBar: 6.0 },
      { weather: noThermalClear, seed: 1401, controlScript: glideCtrl }
    );
    const resTh = runHeadlessFlight(
      gliderLoadout,
      { angleDeg: 48, fillRatio: 0.35, targetPressureBar: 6.0 },
      { weather: withThermalClear, seed: 1401, controlScript: glideCtrl }
    );

    // Extreme dual-thermal + endgame glider anti-perpetual-motion matrix
    const endgameGlider: Loadout = {
      bottle: 'bottle_soda',
      nose: 'nose_fairing',
      fins: 'fins_balsa_glider',
      nozzle: 'nozzle_narrow',
      avionics: 'avionics_stage2',
    };
    const extremeDualThermal = generateWeatherProfile(1402, 2, 300, {
      kind: 'clear_hot',
      tempC: 35,
      pAmbHpa: 990,
      windGroundMs: 2.0,
      windUpperMs: 3.5,
      gustAmpMs: 1.0,
      thermals: [
        { xCenterM: 110, sigmaM: 24, strengthMs: 4.2, yCapM: 100, phaseRad: 0, freqRadS: 0.3 },
        { xCenterM: 260, sigmaM: 24, strengthMs: 4.2, yCapM: 105, phaseRad: 1.2, freqRadS: 0.4 },
      ],
    });

    let worstStressTime = 0;
    let maxStressAlt = 0;
    for (const angleDeg of [40, 50, 62]) {
      const stressRes = runHeadlessFlight(
        endgameGlider,
        { angleDeg, fillRatio: 0.35, targetPressureBar: 10.5 },
        {
          weather: extremeDualThermal,
          recordTrail: true,
          seed: 1410 + angleDeg,
          controlScript: (s) => {
            const deployStage2 = s.canDeployStage2 && !s.stageDeployed && s.vy <= 4.5;
            let pitchInput: -1 | 0 | 1 = 0;
            if (s.stageDeployed && !s.onGround) {
              const err = (7.0 * Math.PI) / 180 - s.alpha - 0.2 * s.omega;
              if (err > 0.01) pitchInput = 1;
              else if (err < -0.01) pitchInput = -1;
            }
            return { pitchInput, deployStage2 };
          },
        }
      );
      expect(stressRes.nanDetected).toBe(false);
      expect(stressRes.settled).toBe(true);
      const end = stressRes.trail.at(-1)!;
      const settle = stressRes.events.find(e => e.type === 'settle');
      console.log('[U14 landing]', angleDeg, end.t, end.x, end.y, stressRes.groundTime, settle?.reason);
      expect.soft(stressRes.flightTime).toBeLessThan(55);
      expect.soft(stressRes.groundTime).toBeGreaterThan(0);
      expect.soft(end.y).toBe(0);
      expect.soft(['stopped', 'buried']).toContain(settle?.reason);
      const cap = Math.min(...extremeDualThermal.thermals.map(th => th.yCapM));
      expect(stressRes.peakAltitude).toBeLessThanOrEqual(cap + 30);
      worstStressTime = Math.max(worstStressTime, stressRes.flightTime);
      maxStressAlt = Math.max(maxStressAlt, stressRes.peakAltitude);
    }

    // Inversion lid check: directly above yCapM, wy === 0
    const lidSample = createAirFieldSample();
    sampleAirField(withThermalClear, 105, 95, 1.0, lidSample);
    expect(lidSample.wy).toBe(0);
    // Below ground rise (y <= 3m), wy === 0
    sampleAirField(withThermalClear, 105, 3, 1.0, lidSample);
    expect(lidSample.wy).toBe(0);

    // 2,000-step hot-path micro-benchmark with full weather active
    // Preallocate enough launches to benchmark 2,000 active steps, never settled no-ops.
    const flights = Array.from({ length: 4 }, () => {
      const { state } = initFlight(
        gliderLoadout,
        { angleDeg: 48, fillRatio: 0.35, targetPressureBar: 6.0 },
        { weather: extremeDualThermal, seed: 1499 }
      );
      return { state, aero: state.aeroScratch, wind: state.windSample };
    });
    const neutral = { pitchInput: 0, deployStage2: false } as const;
    let flight = 0;
    let sharedEmpty: readonly unknown[] | undefined;
    let emptySteps = 0;
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) {
      const state = flights[flight].state;
      const before = state.events.length;
      const batch = stepPhysics(state, neutral, PHYSICS_CONSTANTS.FIXED_DT);
      if (batch.length !== state.events.length - before) throw new Error('event batch mismatch');
      if (!batch.length) {
        sharedEmpty ??= batch;
        if (sharedEmpty !== batch) throw new Error('new empty event batch');
        emptySteps++;
      }
      if (state.settled) flight++;
    }
    const elapsedMs = performance.now() - t0;
    const benchSimTime = flights.reduce((sum, f) => sum + f.state.t, 0);
    expect(benchSimTime).toBeCloseTo(2000 * PHYSICS_CONSTANTS.FIXED_DT, 7);
    expect(emptySteps).toBeGreaterThan(0);
    for (const f of flights) {
      expect(f.state.aeroScratch).toBe(f.aero);
      expect(f.state.windSample).toBe(f.wind);
    }

    console.log('[U14]', {
      noThermalX: +resNoTh.xFinal.toFixed(2),
      noThermalAlt: +resNoTh.peakAltitude.toFixed(2),
      withThermalX: +resTh.xFinal.toFixed(2),
      withThermalAlt: +resTh.peakAltitude.toFixed(2),
      thermalGainM: +(resTh.thermalGainM ?? 0).toFixed(2),
      withThermalTime: +resTh.flightTime.toFixed(2),
      worstStressTime: +worstStressTime.toFixed(2),
      maxStressAlt: +maxStressAlt.toFixed(2),
      bench2000StepsMs: +elapsedMs.toFixed(2),
      benchSimTime,
      emptySteps,
    });

    expect(resTh.events.some((e) => e.type === 'thermal_enter')).toBe(true);
    expect(resTh.events.some((e) => e.type === 'thermal_exit')).toBe(true);
    expect(resTh.thermalGainM!).toBeGreaterThanOrEqual(5);
    expect(resTh.xFinal).toBeGreaterThan(resNoTh.xFinal + 30);
    expect(resTh.flightTime).toBeLessThan(55.0);
    expect(elapsedMs).toBeLessThan(200);
  });
});
