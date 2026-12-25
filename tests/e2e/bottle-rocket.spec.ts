import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const SCREENSHOT_DIR = join(process.cwd(), 'tests', 'e2e', 'screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

interface LayoutAuditResult {
  viewport: { width: number; height: number };
  docOverflowX: boolean;
  docOverflowY: boolean;
  clippedElements: string[];
  truncatedElements: string[];
  overlappingPairs: string[];
}

async function auditVisibleLayout(
  page: Page,
  selectors: string[]
): Promise<LayoutAuditResult> {
  return page.evaluate((sels) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const docOverflowX = document.documentElement.scrollWidth > vw + 1;
    const docOverflowY = document.documentElement.scrollHeight > vh + 1;
    const clippedElements: string[] = [];
    const truncatedElements: string[] = [];
    const rects: Array<{ sel: string; r: DOMRect }> = [];

    for (const sel of sels) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;

      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
        clippedElements.push(
          `${sel} (${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} vs ${vw}x${vh})`
        );
      }
      if (
        style.overflowX === 'hidden' &&
        el.scrollWidth > el.clientWidth + 2
      ) {
        truncatedElements.push(
          `${sel} (scrollW=${el.scrollWidth} > clientW=${el.clientWidth})`
        );
      }
      rects.push({ sel, r });
    }

    const overlappingPairs: string[] = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlapX = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const overlapY = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (overlapX > 4 && overlapY > 4) {
          // Ignore parent-child containment
          const elA = document.querySelector(a.sel);
          const elB = document.querySelector(b.sel);
          if (elA && elB && (elA.contains(elB) || elB.contains(elA))) continue;
          overlappingPairs.push(`${a.sel} <-> ${b.sel} (${Math.round(overlapX)}x${Math.round(overlapY)}px)`);
        }
      }
    }

    return {
      viewport: { width: vw, height: vh },
      docOverflowX,
      docOverflowY,
      clippedElements,
      truncatedElements,
      overlappingPairs,
    };
  }, selectors);
}

async function setSliderValue(page: Page, testId: string, value: string): Promise<void> {
  await page.getByTestId(testId).evaluate((el, val) => {
    const input = el as HTMLInputElement;
    input.value = val;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

async function clearStorageAndGoto(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__BOTTLE_ROCKET_QA__));
}

test.describe('Bottle Rocket M1 E2E Acceptance (E01-E04)', () => {
  test('E01: clean newbie first-3-launch economy loop, CoM/CoP update, 25m milestone & save persistence', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await clearStorageAndGoto(page, '/?qa=1&seed=1001');

    // Verify clean initial state: $10, red stability, workshop phase
    const initEco = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getEconomy());
    const initSnap = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    expect(initEco.money).toBe(10);
    expect(initEco.launchCount).toBe(0);
    expect(initSnap.phase).toBe('workshop');
    expect(initSnap.evaluation.stability).toBe('red');
    await expect(page.getByTestId('stability-badge')).toContainText('红灯');

    const beforeComBox = await page.getByTestId('com-marker').boundingBox();
    const beforeCopBox = await page.getByTestId('cop-marker').boundingBox();
    expect(beforeComBox).not.toBeNull();
    expect(beforeCopBox).not.toBeNull();

    // Launch #1 (bare starter)
    await page.getByTestId('btn-to-launchpad').click();
    await expect(page.getByTestId('hud-phase')).toHaveText('发射台待命');
    await setSliderValue(page, 'slider-angle', '45');
    await setSliderValue(page, 'slider-water', '33');
    await setSliderValue(page, 'slider-pressure', '3.5');

    await page.getByTestId('btn-launch').click();
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'flight');
    // Let it fly naturally (speed up slightly via QA timeScale so E2E stays crisp)
    await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.setOverrides({ timeScale: 4 }));
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');

    const ecoAfter1 = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getEconomy());
    expect(ecoAfter1.launchCount).toBe(1);
    expect(ecoAfter1.money).toBeGreaterThanOrEqual(20);
    await expect(page.getByTestId('result-title')).toBeVisible();
    await expect(page.getByTestId('result-diagnosis')).not.toBeEmpty();

    // Return to workshop, buy first upgrade: fins_cardboard ($20)
    await page.getByTestId('btn-workshop').click();
    await page.getByTestId('slot-fins').click();
    await page.getByTestId('part-fins_cardboard').click();

    // Verify CoM/CoP updated & stability turned green
    const snapAfterUpgrade = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    expect(snapAfterUpgrade.economy.unlockedIds).toContain('fins_cardboard');
    expect(snapAfterUpgrade.loadout.fins).toBe('fins_cardboard');
    expect(snapAfterUpgrade.evaluation.stability).toBe('green');
    expect(snapAfterUpgrade.evaluation.sCoM).toBeGreaterThan(snapAfterUpgrade.evaluation.sCoP);
    await expect(page.getByTestId('stability-badge')).toContainText('绿灯');

    // Wait a frame for DOM CoM/CoP markers to reposition
    await page.waitForTimeout(100);
    const afterComBox = await page.getByTestId('com-marker').boundingBox();
    const afterCopBox = await page.getByTestId('cop-marker').boundingBox();
    expect(afterComBox).not.toBeNull();
    expect(afterCopBox).not.toBeNull();
    // Rocket is drawn horizontally nose-right (+X) in workshop:
    // CoM (further right = larger X) must be ahead of CoP (smaller X)
    expect(afterComBox!.x).toBeGreaterThan(afterCopBox!.x);
    // Installing fins shifts CoP noticeably left toward tail compared to bare starter
    expect(afterCopBox!.x).toBeLessThan(beforeCopBox!.x - 10);

    // Verify free switching of owned parts does not deduct money
    const moneyBeforeSwap = snapAfterUpgrade.economy.money;
    await page.getByTestId('part-fins_none').click();
    await page.getByTestId('part-fins_cardboard').click();
    const moneyAfterSwap = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getEconomy().money);
    expect(moneyAfterSwap).toBe(moneyBeforeSwap);

    // Launch #2 with cardboard fins -> break 25m sandbox milestone (+$25)
    await page.getByTestId('btn-to-launchpad').click();
    await setSliderValue(page, 'slider-angle', '45');
    await setSliderValue(page, 'slider-water', '35');
    await setSliderValue(page, 'slider-pressure', '3.5');
    await page.getByTestId('btn-launch').click();
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');

    const ecoAfter2 = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getEconomy());
    expect(ecoAfter2.launchCount).toBe(2);
    expect(ecoAfter2.bestDistance).toBeGreaterThan(25);
    expect(ecoAfter2.reachedMilestones).toContain('ms_sandbox');
    await expect(page.getByTestId('result-reward')).toContainText('校操场沙坑');
    await expect(page.getByTestId('result-reward')).toContainText('+$25');

    // Launch #3: buy nose_cardboard ($20) or retry to complete 3-launch newbie loop
    await page.getByTestId('btn-workshop').click();
    await page.getByTestId('slot-nose').click();
    await page.getByTestId('part-nose_cardboard').click();
    await page.getByTestId('btn-to-launchpad').click();
    const windOnLaunch3 = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().windSpeed);
    expect(windOnLaunch3).toBe(0);
    await page.getByTestId('btn-launch').click();
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');

    const ecoBeforeReload = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getEconomy());
    expect(ecoBeforeReload.launchCount).toBe(3);
    expect(ecoBeforeReload.unlockedIds).toContain('fins_cardboard');
    expect(ecoBeforeReload.unlockedIds).toContain('nose_cardboard');

    // Reload page and verify localStorage persistence
    await page.reload();
    await page.waitForFunction(() => Boolean(window.__BOTTLE_ROCKET_QA__));
    const ecoAfterReload = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getEconomy());
    expect(ecoAfterReload.money).toBe(ecoBeforeReload.money);
    expect(ecoAfterReload.bestDistance).toBeCloseTo(ecoBeforeReload.bestDistance, 4);
    expect(ecoAfterReload.launchCount).toBe(3);
    expect(ecoAfterReload.unlockedIds).toEqual(ecoBeforeReload.unlockedIds);
    expect(ecoAfterReload.equipped).toEqual(ecoBeforeReload.equipped);
    expect(ecoAfterReload.reachedMilestones).toContain('ms_sandbox');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('E02: Space 0.6s anti-mistouch lock, no misleading hints without avionics, and stage2 + A/D controls', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // Part A: No avionics -> no misleading aerial control hint
    await clearStorageAndGoto(page, '/?qa=1&seed=2001&wind=0&unlockAll=1');
    await page.getByTestId('slot-fins').click();
    await page.getByTestId('part-fins_cardboard').click();
    await page.getByTestId('btn-to-launchpad').click();
    await page.getByTestId('btn-launch').click();
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'flight');
    await expect(page.getByTestId('hud-controls-hint')).toBeHidden();
    await page.getByTestId('btn-skip-landing').click();
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');

    // Part B: Equip avionics_stage2 + endgame stable build
    await page.getByTestId('btn-workshop').click();
    await page.getByTestId('slot-bottle').click();
    await page.getByTestId('part-bottle_soda').click();
    await page.getByTestId('slot-nose').click();
    await page.getByTestId('part-nose_fairing').click();
    await page.getByTestId('slot-fins').click();
    await page.getByTestId('part-fins_plastic').click();
    await page.getByTestId('slot-nozzle').click();
    await page.getByTestId('part-nozzle_valve').click();
    await page.getByTestId('slot-avionics').click();
    await page.getByTestId('part-avionics_stage2').click();

    await page.getByTestId('btn-to-launchpad').click();
    await setSliderValue(page, 'slider-angle', '50');
    await setSliderValue(page, 'slider-water', '35');
    await setSliderValue(page, 'slider-pressure', '11.0');

    // Blur slider so Space triggers game window listener cleanly
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    // Press Space to initiate quick pump, then spam Space during quick-pump and first 0.55s of flight
    await page.keyboard.press('Space');
    await page.waitForTimeout(80);
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'flight');

    // Immediately press Space twice within <0.6s
    await page.keyboard.press('Space');
    await page.waitForTimeout(120);
    await page.keyboard.press('Space');

    const earlySnap = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    expect(earlySnap.t).toBeLessThan(0.6);
    expect(earlySnap.canDeployStage2).toBe(false);
    expect(earlySnap.stageDeployed).toBe(false);
    await expect(page.getByTestId('hud-controls-hint')).toBeVisible();

    // Wait until thrust is done and t >= 0.6s (canDeployStage2 === true)
    await page.waitForFunction(
      () => window.__BOTTLE_ROCKET_QA__!.getSnapshot().canDeployStage2 === true
    );
    await page.keyboard.press('Space');
    await page.waitForFunction(
      () => window.__BOTTLE_ROCKET_QA__!.getSnapshot().stageDeployed === true
    );

    const deployedSnap = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    expect(deployedSnap.stageDeployed).toBe(true);
    expect(deployedSnap.events.some((e) => e.type === 'stage_deploy')).toBe(true);

    // Test A/D pitch controls produce opposite control inputs and angular velocity responses
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(260);
    const snapA = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    await page.keyboard.up('KeyA');
    expect(snapA.pitchInput).toBe(1);

    await page.keyboard.down('KeyD');
    await page.waitForTimeout(320);
    const snapD = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    await page.keyboard.up('KeyD');
    expect(snapD.pitchInput).toBe(-1);

    // Holding A pitches nose up (higher omega) while holding D pitches nose down (lower omega)
    expect(snapA.omega).toBeGreaterThan(snapD.omega);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('E03: retry <100ms, param & ghost trail retention, 4th-launch wind notice, zero errors & FPS telemetry', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await clearStorageAndGoto(page, '/?qa=1&seed=3001');

    // Launch #1 with custom params (52 deg, 36% water, 3.3 bar) at normal 1x speed for real FPS sampling
    await page.getByTestId('btn-to-launchpad').click();
    await setSliderValue(page, 'slider-angle', '52');
    await setSliderValue(page, 'slider-water', '36');
    await setSliderValue(page, 'slider-pressure', '3.3');

    const launch1Wind = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().windSpeed);
    expect(launch1Wind).toBe(0);
    await expect(page.locator('#wind-toast')).toBeHidden();

    await page.getByTestId('btn-launch').click();
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'flight');

    // Sample real browser rAF frame deltas & snapshot.fps during active flight
    const fpsReport = await page.evaluate(
      () =>
        new Promise<{
          frames: number;
          avgFps: number;
          avgFrameMs: number;
          p95FrameMs: number;
          maxFrameMs: number;
          snapshotFpsSamples: number[];
          nanDetected: boolean;
        }>((resolve) => {
          const deltas: number[] = [];
          const snapFps: number[] = [];
          let nanDetected = false;
          let last = performance.now();
          const start = last;

          const tick = (now: number) => {
            const dt = now - last;
            last = now;
            if (dt > 0) deltas.push(dt);
            const snap = window.__BOTTLE_ROCKET_QA__!.getSnapshot();
            snapFps.push(snap.fps);
            if (snap.nanDetected) nanDetected = true;

            if (now - start >= 1200 || snap.phase !== 'flight') {
              const sorted = [...deltas].sort((a, b) => a - b);
              const avgFrameMs =
                deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
              const p95FrameMs =
                sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
              const maxFrameMs = sorted[sorted.length - 1] ?? 0;
              resolve({
                frames: deltas.length,
                avgFps: avgFrameMs > 0 ? 1000 / avgFrameMs : 0,
                avgFrameMs,
                p95FrameMs,
                maxFrameMs,
                snapshotFpsSamples: snapFps,
                nanDetected,
              });
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })
    );

    const avgSnapFps =
      fpsReport.snapshotFpsSamples.reduce((a, b) => a + b, 0) /
      Math.max(1, fpsReport.snapshotFpsSamples.length);

    console.log(
      '[E03 FPS TELEMETRY]',
      JSON.stringify({
        frames: fpsReport.frames,
        rafAvgFps: Number(fpsReport.avgFps.toFixed(1)),
        avgFrameMs: Number(fpsReport.avgFrameMs.toFixed(2)),
        p95FrameMs: Number(fpsReport.p95FrameMs.toFixed(2)),
        maxFrameMs: Number(fpsReport.maxFrameMs.toFixed(2)),
        snapshotAvgFps: Number(avgSnapFps.toFixed(1)),
      })
    );
    expect(fpsReport.nanDetected).toBe(false);
    expect(fpsReport.frames).toBeGreaterThan(20);
    // GDD E03 threshold: fps >= 55 during flight
    expect(fpsReport.avgFps).toBeGreaterThanOrEqual(55);

    // Finish launch #1
    const curPhase1 = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase);
    if (curPhase1 === 'flight') {
      await page.getByTestId('btn-skip-landing').click();
    }
    await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');

    // Measure "One-Click Retry" latency (<100ms)
    const retryLatencyMs = await page.evaluate(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-testid="btn-retry"]')!;
      const t0 = performance.now();
      btn.click();
      const phase = window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase;
      const t1 = performance.now();
      if (phase !== 'launchpad') {
        throw new Error(`Expected launchpad after retry click, got ${phase}`);
      }
      return t1 - t0;
    });
    console.log('[E03 RETRY LATENCY]', `${retryLatencyMs.toFixed(2)}ms`);
    expect(retryLatencyMs).toBeLessThan(100);

    // Verify retained parameters and ghost trail on launch #2
    const snapAfterRetry = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    expect(snapAfterRetry.launchParams.angleDeg).toBe(52);
    expect(snapAfterRetry.launchParams.fillRatio).toBeCloseTo(0.36, 2);
    expect(snapAfterRetry.launchParams.targetPressureBar).toBeCloseTo(3.3, 1);
    expect(snapAfterRetry.ghostTrail.length).toBeGreaterThan(5);
    expect(snapAfterRetry.windSpeed).toBe(0);

    // Complete Launch #2 and Launch #3
    for (const expectedLaunch of [2, 3]) {
      await page.getByTestId('btn-launch').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'flight');
      await page.getByTestId('btn-skip-landing').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');
      const eco = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getEconomy());
      expect(eco.launchCount).toBe(expectedLaunch);
      await page.getByTestId('btn-retry').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'launchpad');
    }

    // Launch #4 must introduce wind + wind toast notice
    const snap4 = await page.evaluate(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot());
    expect(snap4.windNoticePending).toBe(true);
    expect(snap4.windSpeed).not.toBe(0);
    await expect(page.locator('#wind-toast')).toBeVisible();
    await expect(page.locator('#wind-toast')).toContainText('起风了');
    await expect(page.getByTestId('hud-wind')).not.toContainText('无风');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('E04: capture 4 core screens at 1280x720 & 1440x900 and audit layout overflow/clipping', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const viewports = [
      { width: 1280, height: 720, tag: '1280x720' },
      { width: 1440, height: 900, tag: '1440x900' },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await clearStorageAndGoto(page, '/?qa=1&seed=4001&wind=1.2&unlockAll=1');

      // 1. Workshop CoM/CoP screen (with upgraded stable rocket so preview & markers are rich)
      await page.getByTestId('slot-bottle').click();
      await page.getByTestId('part-bottle_double').click();
      await page.getByTestId('slot-nose').click();
      await page.getByTestId('part-nose_foam').click();
      await page.getByTestId('slot-fins').click();
      await page.getByTestId('part-fins_balsa_glider').click();
      await page.getByTestId('slot-avionics').click();
      await page.getByTestId('part-avionics_stage2').click();
      await page.waitForTimeout(150);

      const wsAudit = await auditVisibleLayout(page, [
        '.top-bar',
        '[data-testid="slot-bottle"]',
        '[data-testid="slot-avionics"]',
        '[data-testid="stability-badge"]',
        '[data-testid="com-marker"]',
        '[data-testid="cop-marker"]',
        '.legend-bar',
        '[data-testid="btn-to-launchpad"]',
      ]);
      console.log(`[E04 AUDIT workshop ${vp.tag}]`, JSON.stringify(wsAudit));
      expect(wsAudit.docOverflowX).toBe(false);
      expect(wsAudit.docOverflowY).toBe(false);
      expect(wsAudit.clippedElements).toEqual([]);

      await page.screenshot({
        path: join(SCREENSHOT_DIR, `workshop-${vp.tag}.png`),
      });

      // Run 1 quick flight first so ghost trail exists for screenshot #3
      await page.getByTestId('btn-to-launchpad').click();
      await setSliderValue(page, 'slider-angle', '48');
      await setSliderValue(page, 'slider-water', '35');
      await setSliderValue(page, 'slider-pressure', '7.2');
      await page.getByTestId('btn-launch').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'flight');
      await page.getByTestId('btn-skip-landing').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');
      await page.getByTestId('btn-retry').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'launchpad');

      // 2. Launchpad Red-Zone Warning screen (bottle_double safe=7.2, burst=9.0 -> set 8.4 bar)
      await setSliderValue(page, 'slider-pressure', '8.4');
      await page.waitForTimeout(150);

      const padAudit = await auditVisibleLayout(page, [
        '[data-testid="hud-phase"]',
        '[data-testid="hud-distance"]',
        '[data-testid="hud-altitude"]',
        '[data-testid="hud-wind"]',
        '#btn-top-workshop',
        '#launchpad-deck',
        '[data-testid="btn-pump"]',
        '[data-testid="btn-launch"]',
      ]);
      console.log(`[E04 AUDIT launchpad ${vp.tag}]`, JSON.stringify(padAudit));
      expect(padAudit.docOverflowX).toBe(false);
      expect(padAudit.docOverflowY).toBe(false);
      expect(padAudit.clippedElements).toEqual([]);

      await page.screenshot({
        path: join(SCREENSHOT_DIR, `launchpad-redzone-${vp.tag}.png`),
      });

      // 3. In-flight HUD + Ghost Trail screen (safe pressure 7.2 bar, wait until airborne & stage2 ready)
      await setSliderValue(page, 'slider-pressure', '7.2');
      await page.getByTestId('btn-launch').click();
      await page.waitForFunction(
        () => {
          const s = window.__BOTTLE_ROCKET_QA__!.getSnapshot();
          return s.phase === 'flight' && s.t >= 0.8 && s.x > 15;
        }
      );

      const flightAudit = await auditVisibleLayout(page, [
        '[data-testid="hud-phase"]',
        '[data-testid="hud-distance"]',
        '[data-testid="hud-altitude"]',
        '[data-testid="hud-wind"]',
        '[data-testid="hud-controls-hint"]',
        '[data-testid="btn-skip-landing"]',
      ]);
      console.log(`[E04 AUDIT flight ${vp.tag}]`, JSON.stringify(flightAudit));
      expect(flightAudit.docOverflowX).toBe(false);
      expect(flightAudit.docOverflowY).toBe(false);
      expect(flightAudit.clippedElements).toEqual([]);

      await page.screenshot({
        path: join(SCREENSHOT_DIR, `flight-hud-ghost-${vp.tag}.png`),
      });

      // Finish this flight and trigger a classic failure title card (burst: 高压锅奇迹)
      await page.getByTestId('btn-skip-landing').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');
      await page.getByTestId('btn-retry').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'launchpad');

      // 4. Failure Title Result Card (pressure = pBurstBar = 9.0 -> guaranteed burst 高压锅奇迹)
      await setSliderValue(page, 'slider-pressure', '9.0');
      await page.getByTestId('btn-launch').click();
      await page.waitForFunction(() => window.__BOTTLE_ROCKET_QA__!.getSnapshot().phase === 'result');
      await page.waitForTimeout(150);

      const resultTitleText = await page.getByTestId('result-title').textContent();
      expect(resultTitleText).toContain('高压锅奇迹');

      const resultAudit = await auditVisibleLayout(page, [
        '.result-card',
        '[data-testid="result-distance"]',
        '[data-testid="result-title"]',
        '[data-testid="result-diagnosis"]',
        '[data-testid="result-reward"]',
        '[data-testid="btn-retry"]',
        '[data-testid="btn-workshop"]',
      ]);
      console.log(`[E04 AUDIT result ${vp.tag}]`, JSON.stringify(resultAudit));
      expect(resultAudit.docOverflowX).toBe(false);
      expect(resultAudit.docOverflowY).toBe(false);
      expect(resultAudit.clippedElements).toEqual([]);

      await page.screenshot({
        path: join(SCREENSHOT_DIR, `result-failure-${vp.tag}.png`),
      });
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
