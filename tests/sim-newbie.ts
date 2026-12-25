import assert from 'node:assert/strict';
import { GameController } from '../src/sim';

// A reproducible starter route, not a prediction of player behaviour.
for (let seed = 1; seed <= 500; seed++) {
  const ctrl = new GameController({ seed, storage: {
    getItem: () => null, setItem() {}, removeItem() {},
  } });
  for (const fill of [0.33, 0.35]) {
    ctrl.goToLaunchpad();
    ctrl.setAngle(45);
    ctrl.setFillRatio(fill);
    ctrl.setTargetPressure(3.5);
    ctrl.startLaunch(true);
    ctrl.skipLanding();
    assert.equal(ctrl.getSnapshot().phase, 'result', 'settlement seed=' + seed);
    if (fill === 0.33) {
      ctrl.goToWorkshop();
      assert(ctrl.buyPart('fins_cardboard'), 'upgrade seed=' + seed);
    }
  }
  assert.equal(ctrl.getEconomy().launchCount, 2);
  assert(ctrl.getEconomy().reachedMilestones.includes('ms_sandbox'), 'sandbox seed=' + seed);
}
console.log('500 seeds / 1000 launches: upgrade and sandbox passed');
