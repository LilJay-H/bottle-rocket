import { expect, it } from 'vitest';
import { DEFAULT_LOADOUT as bare, DISCOVERIES, MILESTONES, resolveLoadout } from '../src/catalog';
import { runHeadlessFlight, evaluateLoadout } from '../src/physics';
import { bakeRocketSpec, getDiyUnlockState, sanitizeDiyForPlayer } from '../src/diy';
import { computeHwmReward } from '../src/economy';
import { classifyWaterBucket } from '../src/notebook';
import { GameController } from '../src/sim';
import { SaveStore, SAVE_STORAGE_KEY_V1, SAVE_STORAGE_KEY } from '../src/storage';
import type { DiyConfig, Loadout, PropellantId } from '../src/types/contracts';

const dual = {...bare, nose:'nose_cardboard', fins:'fins_cardboard'};
const cola = {...dual, bottle:'bottle_cola', nozzle:'nozzle_rubber', fins:'fins_plastic'};
const fly = (l:Loadout,diy:Partial<DiyConfig>={},targetPressureBar=6.5,angleDeg=45,fillRatio=.35) =>
  runHeadlessFlight(l,{targetPressureBar,angleDeg,fillRatio},{diy,burstRoll:.5});

it('U08: conserved tail, intermediate optimum and paper shear boundary',()=>{
  const sweep=[5,7,10,16].map(nozzleBoreMm=>fly(cola,{nozzleBoreMm}));
  const x=sweep.map(s=>s.xFinal);
  expect(x[1]).toBe(Math.max(...x));
  expect(x[1]).toBeGreaterThan(x[0]);
  expect(sweep.every(s=>s.settled && !s.burstOccurred && s.peakQ<1500)).toBe(true);
  const paper=[6,7].map(nozzleBoreMm=>fly({...cola,fins:dual.fins},{nozzleBoreMm},5.5));
  expect(paper.map(s=>s.finBroken)).toEqual([false,true]);
  console.log('[U08]',x,paper.map(s=>s.xFinal));
});

it('U09: fluid density reverses under payload, soap softens q and chemistry bursts',()=>{
  const [water,brine,syrup,soap] = (['prop_water','prop_brine','prop_syrup','prop_soap'] as PropellantId[])
    .map(propellantId=>fly(cola,{propellantId}));
  expect(water.xFinal).toBeGreaterThan(brine.xFinal);
  expect(brine.xFinal).toBeGreaterThan(syrup.xFinal);
  expect(soap.peakQ).toBeLessThan(water.peakQ);
  const heavy = (propellantId:PropellantId)=>fly({...dual,nose:'nose_fairing',avionics:'avionics_gyro'},
    {propellantId,ballastMassKg:.05},3.5,45,.25).xFinal;
  expect(heavy('prop_brine')).toBeGreaterThan(heavy('prop_water'));
  const propellantId='prop_cola_mentos';
  const burst=fly(dual,{propellantId},3.5);
  expect(burst.burstOccurred).toBe(true);
  expect(burst.events.some(e=>e.type==='chem_foam_surge')).toBe(true);
  const taped=fly(dual,{propellantId,tapeWraps:2},3.5);
  expect(taped.xFinal).toBeGreaterThan(fly(dual,{},3.5).xFinal*1.1);
  console.log('[U09]',water.xFinal,brine.xFinal,syrup.xFinal,soap.peakQ,water.peakQ,heavy('prop_water'),heavy('prop_brine'),taped.xFinal);
});

it('U10: ballast, free tuning and excessive trim penalty',()=>{
  const balanced=fly(bare,{ballastMassKg:.045,ballastS:.95},3.5,45,.4);
  expect(balanced.smDry).toBeGreaterThan(fly(bare,{},3.5).smDry);
  expect(balanced.xFinal).toBeGreaterThan(24);
  const base=fly(dual,{},3.5);
  const tuned=fly(dual,{tapeWraps:2,wingIncDeg:4,trimDeg:1.5,nozzleBoreMm:6},4.7,35,.5);
  expect(tuned.xFinal).toBeGreaterThanOrEqual(1.5*base.xFinal);
  const glide=(trimDeg:number)=>fly({...cola,fins:'fins_balsa_glider'},{trimDeg,wingIncDeg:4});
  const bad=glide(6);
  expect(bad.totalRollDeg).toBeGreaterThan(360);
  expect(bad.xFinal).toBeLessThan(glide(0).xFinal);
  expect(bad.events.some(e=>e.type==='stall_state' && e.stalling)).toBe(true);
  console.log('[U10]',balanced.xFinal,base.xFinal,tuned.xFinal,bad.totalRollDeg,bad.xFinal);
});

it('DIY gates, immutable pressure limits and launch mass preview',()=>{
  expect([0,25,60].map(h=>getDiyUnlockState(h)).map(u=>[u.tape,u.propellant,u.finTrim]))
    .toEqual([[true,false,false],[true,true,false],[true,true,true]]);
  const d=sanitizeDiyForPlayer({trimDeg:6,ballastMassKg:.031,tapeWraps:2,propellantId:'prop_brine'},60,false);
  expect(d).toMatchObject({trimDeg:1.5,ballastMassKg:.03});
  const spec=bakeRocketSpec(resolveLoadout(dual),d);
  expect(Object.isFrozen(spec)).toBe(true);
  expect(spec.pSafeEffBar).toBeCloseTo(4.75);
  expect(evaluateLoadout(dual,.35,undefined,d).sm).toBeCloseTo(fly(dual,d,3.5).smInitial,10);
});

it('economy integral and discovery pool match the pre-tower budget',()=>{
  expect([60,220,550].map(x=>computeHwmReward(0,x))).toEqual([48,152,317]);
  expect(Array.from({length:5500},(_,i)=>computeHwmReward(i/10,(i+1)/10)).reduce((a,b)=>a+b)).toBe(317);
  const rewards=['T1','T2','T3','weather','fun'].map(t=>DISCOVERIES.filter(d=>d.tier===t).reduce((a,b)=>a+b.reward,0));
  expect(rewards).toEqual([65,150,180,90,0]);
  expect(10+317+MILESTONES.slice(0,5).reduce((a,b)=>a+b.reward,0)+rewards.reduce((a,b)=>a+b)).toBe(1287);
});

it('notebook deduplicates retries, Pin compares and refund cannot be repeated',()=>{
  expect([.09,.1,.3,.4,.65,.66].map(f=>classifyWaterBucket(bare.bottle,f,false)))
    .toEqual(['low',null,'mid','mid',null,'high']);
  const c=new GameController({storage:null,windOverride:0});
  function launch(angle=45){
    c.goToLaunchpad(); c.setAngle(angle); c.startLaunch(true);
    for(let i=0;i<500 && c.getSnapshot().phase!=='result';i++) c.update(.05);
    expect(c.getSnapshot().phase).toBe('result');
    return c.getSnapshot().lastResult!;
  }
  expect(launch().rewardBreakdown.newDiscoveries?.some(d=>d.id==='disc_t1_first_fail')).toBe(true);
  c.pinLastFlight();
  expect(launch().rewardBreakdown.total).toBe(0);
  expect(c.getSnapshot().recentNotebook).toHaveLength(1);
  expect(launch(35).pinComparison?.changedVars).toHaveLength(1);
  c.goToWorkshop();
  const cash=c.getEconomy().money;
  expect(c.buyPart(dual.fins)).toBe(true);
  expect(c.refundPart(dual.fins)).toBe(true);
  expect(c.refundPart(dual.fins)).toBe(false);
  expect(c.getEconomy().money).toBe(cash);
  expect(c.getSnapshot().loadout.fins).toBe(bare.fins);
});

it('v1 key migrates once and corrupt v2 falls back safely',()=>{
  const legacy={money:88,bestDistance:65,launchCount:12,reachedMilestones:['ms_wall'],equipped:dual};
  const map=new Map([[SAVE_STORAGE_KEY_V1,JSON.stringify({...legacy,schemaVersion:1,unlockedIds:Object.values(dual)})]]);
  const store=new SaveStore({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)});
  expect(store.load()).toMatchObject({...legacy,schemaVersion:2,waterBuckets:[],claimedDiscoveries:[],pinnedExperiment:null});
  expect(map.has(SAVE_STORAGE_KEY)).toBe(true);
  map.set(SAVE_STORAGE_KEY,'{');
  expect(store.load().launchCount).toBe(0);
});

it('T2: same hardware, changed pressure and 25m gain pay only once',()=>{
  const c = new GameController({storage:null,unlockAll:true,windOverride:0});
  // Hold weather constant across the fourth launch so a new weather bounty cannot mask a duplicate.
  c.setOverrides({weatherPreset:'standard_calm'});
  for(const part of Object.values(cola)) c.equipPart(part);
  function fire(p:number){
    c.goToLaunchpad();
    c.setTargetPressure(p);
    c.startLaunch(true);
    for(let i=0;i<500 && c.getSnapshot().phase!=='result';i++) c.update(.05);
    expect(c.getSnapshot().phase).toBe('result');
    return c.getSnapshot().lastResult!;
  }
  fire(6.5);
  fire(1.5);
  c.pinLastFlight();
  const improved = fire(6.5);
  expect(improved.pinComparison?.changedVars).toHaveLength(1);
  expect(improved.pinComparison!.deltaDistanceM).toBeGreaterThanOrEqual(25);
  expect(improved.rewardBreakdown.newDiscoveries?.map(d=>d.id)).toContain('disc_t2_control_var');
  expect(fire(6.5).rewardBreakdown.total).toBe(0);
  const headless = runHeadlessFlight(cola,{angleDeg:45,fillRatio:.35,targetPressureBar:6.5},{prevBestDistance:60});
  expect(headless.digest?.deltaBestM).toBeCloseTo(headless.xFinal-60);
  expect(headless.digest?.experimentSignature).toMatch(/^exp_/);
});
