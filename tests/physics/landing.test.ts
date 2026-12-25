import { expect, it } from 'vitest';
import { GameController } from '../../src/sim';
import type { FlightState } from '../../src/physics';

function launch() {
  const game = new GameController({ storage: null, windOverride: 0 });
  game.goToLaunchpad();
  game.startLaunch(true);
  const internal = game as unknown as { flight: FlightState; finalizeFlight(): void };
  return { game, internal, f: internal.flight };
}

it.each([false, true])('watchdog abort cannot earn tower or cash, grounded=%s', grounded => {
  const { game, f } = launch();
  const before = game.getEconomy();
  Object.assign(f, { x: 600, y: grounded ? 0 : 12, onGround: grounded,
    t: f.maxFlightTime - 0.001 });
  game.update(0.03);
  expect(f.events.at(-1)).toMatchObject({ type: 'settle', reason: 'timeout' });
  expect(f.onGround).toBe(grounded);
  expect(game.getSnapshot().phase).toBe('launchpad');
  expect(game.getEconomy()).toEqual(before);
});

it.each([0, 600])('settles once after a real flight from x=%i', x => {
  const { game, internal, f } = launch();
  f.x = x;
  const before = game.getEconomy();
  internal.finalizeFlight();
  expect(game.getEconomy()).toEqual(before);
  game.skipLanding();
  const after = game.getEconomy();
  expect(after.launchCount).toBe(1);
  expect(after.money - before.money).toBe(after.lastResult!.rewardBreakdown.total);
  expect(after.reachedMilestones.includes('ms_tower')).toBe(x > 0);
  internal.finalizeFlight();
  game.skipLanding();
  game.update(0.05);
  expect(game.getEconomy()).toEqual(after);
});

it('burst remains a failure and pays its ordinary reward once', () => {
  const game = new GameController({ storage: null, windOverride: 0 });
  game.goToLaunchpad();
  game.setTargetPressure(100);
  game.setOverrides({ burstRoll: 0 });
  const before = game.getEconomy();
  game.startLaunch(true);
  game.skipLanding();
  const after = game.getEconomy();
  expect(after.lastResult).toMatchObject({ isFailure: true, xFinal: 0 });
  expect(after.money - before.money).toBe(after.lastResult!.rewardBreakdown.total);
  game.skipLanding();
  game.update(1);
  expect(game.getEconomy()).toEqual(after);
});
