import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_PARTS,
  BOTTLE_PARTS,
  DEFAULT_LOADOUT,
  DISTANCE_TIER_TITLES,
  FAILURE_TITLES,
  MILESTONES,
  PARTS_BY_ID,
  PHYSICS_CONSTANTS,
} from '../src/catalog';
import { evaluateLoadout, runHeadlessFlight } from '../src/physics';
import type { HeadlessControlScript, Loadout } from '../src/types/contracts';

describe('Bottle Rocket Physics Kernel — U01..U07', () => {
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
