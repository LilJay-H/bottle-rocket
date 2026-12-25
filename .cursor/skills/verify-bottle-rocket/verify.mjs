#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, preview } from 'vite';
import { chromium } from '@playwright/test';

const doctor = process.argv.includes('--doctor');
const root = 'test-results/verify-bottle-rocket';
await mkdir(root, { recursive: true });
const proof = await mkdtemp(join(root, doctor ? 'doctor-' : 'run-'));
console.log('Evidence', proof);
const run = {
  revision: execFileSync('git', ['rev-parse','HEAD'], { encoding: 'utf8' }).trim(),
  viewport: { width: 1280, height: 720 }, doctor, actions: [], errors: []
};
const dist = await mkdtemp(join(tmpdir(), 'rocket-preview-'));
let server, browser, page;
const save = () => page.evaluate(() => JSON.parse(localStorage.getItem('bottle_rocket_save_v2')));
const id = name => page.getByTestId(name);
const click = async name => {
  run.actions.push({ click: name });
  await id(name).click();
};
async function capture(name) {
  const state = await save();
  const result = await id('result-distance').isVisible();
  const pin = state?.pinnedExperiment;
  const step = {
    name, pinLabel: pin?.label, money: state?.money, launches: state?.launchCount, best: state?.bestDistance,
    fins: state?.equipped.fins, pin: pin?.id, pinPoints: pin?.trail.length,
    distance: result ? await id('result-distance').innerText() : undefined,
    reward: result ? await id('result-reward').innerText() : undefined,
    diagnosis: result ? await id('result-diagnosis').innerText() : undefined
  };
  run.actions.push(step);
  console.log(step.name, step.launches ?? '-', step.money ?? '-', step.distance ?? '-');
  await page.screenshot({ path: join(proof, name+'.jpg'), quality: 86 });
  await writeFile(join(proof,name+'.aria.txt'), await page.locator('body').ariaSnapshot());
  return state;
}
async function launch(n, keyboard=false) {
  await id('btn-launch').waitFor();
  if (keyboard) {
    run.actions.push({ key: 'Space' });
    await page.keyboard.press('Space');
  } else await click('btn-launch');
  await id('btn-launch').waitFor({ state:'hidden' });
  await id('btn-skip-landing').waitFor();
  await capture('flight-'+n);
  await id('result-distance').waitFor({ timeout: 60000 });
  const state = await capture('result-'+n);
  assert.equal(state.launchCount,n);
  assert.equal(parseFloat(await id('result-distance').innerText()), Number(state.recentNotebook[0].xFinal.toFixed(1)));
  return state;
}
async function drive() {
  await click('btn-to-launchpad');
  const first = await launch(1);
  assert(first.money >= 20 && first.claimedDiscoveries.includes('disc_t1_first_fail'));
  await click('btn-workshop');
  await click('slot-fins');
  await click('part-fins_cardboard');
  await page.locator('[data-testid="part-fins_cardboard"].equipped').waitFor();
  const built = await capture('assembled');
  assert.equal(built.money,first.money-20);
  assert.equal(built.equipped.fins,'fins_cardboard');
  await click('btn-to-launchpad');
  await id('btn-launch').waitFor();
  await capture('pad');
  const second = await launch(2,true);
  assert(second.bestDistance >= 25 && second.reachedMilestones.includes('ms_sandbox'));
  assert.match(await id('result-reward').innerText(),/沙坑.*\+\$20/);
  run.actions.push({ click:'#pin' });
  await page.locator('#pin').click();
  await page.getByRole('button',{name:/已钉为基准/}).waitFor();
  const pinned = (await capture('pinned')).pinnedExperiment;
  assert(pinned.trail.length>2 && pinned.xFinal===second.bestDistance);
  await click('btn-retry');
  await id('btn-launch').waitFor();
  const retry = await capture('retry');
  assert.deepEqual(retry.lastLaunchParams,second.lastLaunchParams);
  assert.equal(Number(await id('slider-angle').inputValue()),second.lastLaunchParams.angleDeg);
  assert.equal(Number(await id('slider-water').inputValue()),second.lastLaunchParams.fillRatio*100);
  assert.equal(Number(await id('slider-pressure').inputValue()),second.lastLaunchParams.targetPressureBar);
  const third = await launch(3);
  assert.equal(third.money,second.money);
  assert.match(await id('result-reward').innerText(),/\+\$0/);
  assert.match(await id('result-diagnosis').innerText(),/同参数复测/);
  run.actions.push({ key:'Space' });
  await page.keyboard.press('Space');
  await id('btn-launch').waitFor();
  run.actions.push({ reload:true });
  await page.reload();
  await id('btn-to-launchpad').waitFor();
  await click('slot-fins');
  await page.locator('[data-testid="part-fins_cardboard"].equipped').waitFor();
  assert.equal(await page.locator('#ws-money').innerText(),'$'+third.money);
  assert((await page.locator('#ws-best').innerText()).includes(third.bestDistance.toFixed(1)));
  run.actions.push({ click:'#journal' });
  await page.locator('#journal').click();
  await page.locator('#book').waitFor();
  const notes = await page.locator('#notes').innerText();
  assert(!notes.includes('基准 基准'));
  assert(notes.includes(pinned.label) && notes.includes('#3 '));
  const loaded = await capture('reloaded');
  assert.deepEqual(loaded.pinnedExperiment,pinned);
  assert.equal(loaded.launchCount,3);
  assert.equal(loaded.schemaVersion,2);
}
try {
  await build({ build:{outDir:dist}, logLevel:'error' });
  server = await preview({ build:{outDir:dist}, preview:{host:'127.0.0.1',port:0,strictPort:true} });
  run.url = 'http://127.0.0.1:'+server.httpServer.address().port+'/';
  browser = await chromium.launch({ executablePath:chromium.executablePath() });
  run.browser = browser.version();
  page = await browser.newPage({ viewport:run.viewport });
  page.setDefaultTimeout(8000);
  page.on('response', r=>{ if(r.status()>=400) run.errors.push(r.status()+' '+r.url()); });
  page.on('pageerror', e=>run.errors.push(String(e)));
  page.on('console', m=>{ if(m.type()==='error') run.errors.push(m.text()+' '+m.location().url); });
  const res = await page.goto(run.url);
  run.http = res.status();
  assert.equal(run.http,200);
  assert.equal(await res.text(),await readFile(join(dist,'index.html'),'utf8'));
  await id('btn-to-launchpad').waitFor();
  assert(await id('btn-to-launchpad').isEnabled());
  assert.equal(await page.locator('#ws-money').innerText(),'$10');
  assert.equal(await page.evaluate(()=>typeof window.__BOTTLE_ROCKET_QA__),'undefined');
  assert.equal(await save(),null);
  await capture('ready');
  if(!doctor) await drive();
  assert.deepEqual(run.errors,[]);
  run.passed = true;
} catch (error) {
  run.failure = String(error);
  await page?.screenshot({path:join(proof,'failure.jpg')}).catch(()=>{});
  throw error;
} finally {
  await Promise.allSettled([browser?.close(),server?.close()]);
  await rm(dist,{recursive:true,force:true});
  run.closed = !server?.httpServer.listening && !browser?.isConnected();
  await writeFile(join(proof,'run.json'),JSON.stringify(run,null,2)+'\n');
  assert(run.closed);
  assert((await readFile(join(proof,run.passed && !doctor?'reloaded.jpg':'run.json'))).length>0);
  console.log('Closed, evidence retained:',proof);
}
