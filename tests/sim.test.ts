import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_PARTS } from '../src/catalog';
import { GameController, parseURLQAConfig } from '../src/sim';
import { SAVE_STORAGE_KEY, SaveStore } from '../src/storage';
import type { StorageLike } from '../src/storage';

function createMemoryStorage(): StorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe('Simulation Controller, Economy, Wind Rules & Storage', () => {
  it('completes newbie 1-2 launch economy loop ($10 -> >=$20 -> buy fins -> >25m sandbox -> save reload)', () => {
    const storage = createMemoryStorage();
    const ctrl = new GameController({ storage, seed: 42 });

    expect(ctrl.getEconomy().money).toBe(10);
    expect(ctrl.getSnapshot().phase).toBe('workshop');

    // Launch #1 bare starter
    ctrl.goToLaunchpad();
    ctrl.setAngle(45);
    ctrl.setFillRatio(0.33);
    ctrl.setTargetPressure(3.5);
    expect(ctrl.getSnapshot().windSpeed).toBe(0);

    ctrl.startLaunch(true);
    expect(ctrl.getSnapshot().phase).toBe('flight');
    ctrl.skipLanding();
    expect(ctrl.getSnapshot().phase).toBe('result');

    const ecoAfter1 = ctrl.getEconomy();
    expect(ecoAfter1.money).toBeGreaterThanOrEqual(20);
    expect(ecoAfter1.launchCount).toBe(1);
    expect(ctrl.getSnapshot().ghostTrail.length).toBeGreaterThan(2);

    // Go to workshop, buy fins_cardboard ($20)
    ctrl.goToWorkshop();
    const bought = ctrl.buyPart('fins_cardboard');
    expect(bought).toBe(true);
    expect(ctrl.getSnapshot().evaluation.stability).toBe('green');

    // Re-equipping owned parts is always free
    const moneyBeforeSwitch = ctrl.getEconomy().money;
    expect(ctrl.equipPart('fins_none')).toBe(true);
    expect(ctrl.equipPart('fins_cardboard')).toBe(true);
    expect(ctrl.getEconomy().money).toBe(moneyBeforeSwitch);

    // Launch #2 with cardboard fins -> breaks 25m sandbox milestone (+$25)
    ctrl.goToLaunchpad();
    ctrl.setAngle(45);
    ctrl.setFillRatio(0.35);
    ctrl.setTargetPressure(3.5);
    ctrl.startLaunch(true);
    ctrl.skipLanding();

    const ecoAfter2 = ctrl.getEconomy();
    expect(ecoAfter2.bestDistance).toBeGreaterThan(25);
    expect(ecoAfter2.reachedMilestones).toContain('ms_sandbox');

    // Reload from storage: progress persists
    const reloaded = new GameController({ storage, seed: 42 });
    expect(reloaded.getEconomy().money).toBe(ecoAfter2.money);
    expect(reloaded.getEconomy().bestDistance).toBeCloseTo(ecoAfter2.bestDistance, 5);
    expect(reloaded.getEconomy().unlockedIds).toContain('fins_cardboard');
    expect(reloaded.getEconomy().reachedMilestones).toContain('ms_sandbox');
  });

  it('enforces wind schedule: calm for first 3 launches, wind notice on 4th, reroll every 3 valid flights', () => {
    const storage = createMemoryStorage();
    const ctrl = new GameController({ storage, seed: 777 });

    for (let i = 0; i < 3; i++) {
      ctrl.goToLaunchpad();
      expect(ctrl.getSnapshot().windSpeed).toBe(0);
      expect(ctrl.getSnapshot().windNoticePending).toBe(false);
      ctrl.startLaunch(true);
      ctrl.skipLanding();
    }

    // 4th launch triggers wind notice and non-zero wind
    ctrl.goToLaunchpad();
    const snap4 = ctrl.getSnapshot();
    expect(snap4.windNoticePending).toBe(true);
    expect(snap4.windSpeed).not.toBe(0);
    const windBlock1 = snap4.windSpeed;

    // Launches 4 and 5 keep the same wind (anti-SL)
    ctrl.startLaunch(true);
    ctrl.skipLanding();
    ctrl.goToLaunchpad();
    expect(ctrl.getSnapshot().windSpeed).toBe(windBlock1);
    expect(ctrl.getSnapshot().windNoticePending).toBe(false);

    // QA override takes immediate precedence
    ctrl.setOverrides({ windSpeed: -2.2 });
    expect(ctrl.getSnapshot().windSpeed).toBe(-2.2);
    ctrl.setOverrides({ windSpeed: null });
    expect(ctrl.getSnapshot().windSpeed).toBe(windBlock1);
  });

  it('prevents Space quick-pump double trigger and 0.6s premature stage2 deployment', () => {
    const storage = createMemoryStorage();
    const ctrl = new GameController({ storage, seed: 123, unlockAll: true });
    ctrl.equipPart('bottle_soda');
    ctrl.equipPart('nose_fairing');
    ctrl.equipPart('fins_plastic');
    ctrl.equipPart('nozzle_valve');
    ctrl.equipPart('avionics_stage2');

    ctrl.goToLaunchpad();
    ctrl.setAngle(50);
    ctrl.setFillRatio(0.35);
    ctrl.setTargetPressure(11.0);

    // Trigger Space -> enters 0.35s quick pump
    ctrl.triggerSpace();
    expect(ctrl.getSnapshot().isQuickPumping).toBe(true);
    expect(ctrl.getSnapshot().phase).toBe('launchpad');

    // Second rapid Space press during quick pump does NOT prematurely ignite or deploy
    ctrl.triggerSpace();
    expect(ctrl.getSnapshot().phase).toBe('launchpad');

    // Complete quick pump -> enters flight
    for (let i = 0; i < 40; i++) ctrl.update(1 / 60);
    expect(ctrl.getSnapshot().phase).toBe('flight');

    // Rapid Space press immediately after ignition (<0.6s) must NOT deploy stage2
    ctrl.triggerSpace();
    ctrl.update(1 / 60);
    expect(ctrl.getSnapshot().stageDeployed).toBe(false);

    // Advance past 0.6s and airTailDone -> Space deploys stage2 cleanly
    for (let i = 0; i < 60; i++) ctrl.update(1 / 60);
    expect(ctrl.getSnapshot().canDeployStage2).toBe(true);
    ctrl.triggerSpace();
    ctrl.update(1 / 60);
    expect(ctrl.getSnapshot().stageDeployed).toBe(true);
  });

  it('handles corrupted localStorage gracefully and parses QA URL parameters', () => {
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, '{broken-json');
    const store = new SaveStore(storage);
    const loaded = store.load();
    expect(loaded.money).toBe(10);
    expect(loaded.equipped.bottle).toBe('bottle_mineral');

    // Wrong schemaVersion resets cleanly
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify({ schemaVersion: 999, money: 999999 }));
    expect(store.load().money).toBe(10);

    // URL QA config parsing
    const qa = parseURLQAConfig('?qa=1&seed=54321&wind=-1.5&unlockAll=1', false);
    expect(qa.qaEnabled).toBe(true);
    expect(qa.seed).toBe(54321);
    expect(qa.windOverride).toBe(-1.5);
    expect(qa.unlockAll).toBe(true);

    const ctrlAll = new GameController({ storage: createMemoryStorage(), unlockAll: true });
    expect(ctrlAll.getEconomy().unlockedIds.length).toBe(ALL_PARTS.length);
  });

  it('keeps src/physics/ 100% pure (zero DOM, Canvas, Audio, window, Math.random)', () => {
    const physicsDir = join(process.cwd(), 'src', 'physics');
    const files = readdirSync(physicsDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    const forbidden = [
      /\bwindow\b/,
      /\bdocument\b/,
      /\bMath\.random\b/,
      /\bAudioContext\b/,
      /\bHTMLCanvasElement\b/,
      /\blocalStorage\b/,
    ];

    for (const file of files) {
      const content = readFileSync(join(physicsDir, file), 'utf-8');
      for (const pattern of forbidden) {
        expect(content, `${file} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
