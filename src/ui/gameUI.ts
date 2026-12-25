import { classifyWaterBucket } from '../notebook';
import gameplay from '../catalog/gameplay.json';
import {
  DISCOVERIES, PROPELLANTS, DIY_BOUNDS,
  ALL_PARTS, PARTS_BY_SLOT,
  SLOT_LABELS,
  SLOT_ORDER,
} from '../catalog';
import { CanvasStage, RocketRenderer } from '../render';
import type {
  AnyPart, DiyConfig, RunResult,
  GameActions,
  PartSlot,
  SimSnapshot,
} from '../types/contracts';

const partTips: Record<string, string[]> = {
  title_burst: ['bottle_cola', 'bottle_soda'],
  title_bottle_split: ['bottle_soda'],
  title_fin_snap: ['fins_plastic', 'nozzle_narrow'],
  title_sky_gyro: ['fins_cardboard', 'nose_cardboard'],
  title_tier_scientist: ['bottle_cola', 'nozzle_rubber'],
  title_tier_newton: ['bottle_cola', 'nose_fairing'],
  title_tier_agency: ['bottle_soda', 'fins_balsa_glider', 'avionics_servo'],
};

function resultAdvice(s: SimSnapshot, { titleId, diagnosis }: RunResult): string {
  const { economy: e, loadout } = s;
  const affordable = ALL_PARTS.filter(p =>
    p.price > 0 && p.price <= e.money && !e.unlockedIds.includes(p.id) && loadout[p.slot] !== p.id
  );
  if (affordable.length) {
    const part = partTips[titleId]?.map(id => affordable.find(p => p.id === id)).find(Boolean);
    return part ? `${diagnosis}工坊可购：${part.name}（$${part.price}）。` : diagnosis;
  }

  const pending = (id: string) => DISCOVERIES.find(d =>
    d.id === id && e.bestDistance >= d.unlockHwmM && !e.claimedDiscoveries?.includes(id)
  );
  const experiment = (d: typeof DISCOVERIES[number], action: string) =>
    `手账「${d.title}」：${action}，完成 +$${d.reward}。`;
  const water = pending('disc_t1_water_curve');
  if (water) {
    const missing = [5, 35, 70].filter(percent => {
      const bucket = classifyWaterBucket(loadout.bottle, percent / 100, false);
      return bucket && !s.waterBuckets?.includes(bucket);
    });
    if (missing.length) {
      return experiment(water, `用普通矿泉水瓶，水量调至 ${missing.join('%、')}%${missing.length > 1 ? ' 各' : ' '}发一次且不爆瓶`);
    }
  }
  const edge = pending('disc_t1_red_edge');
  if (edge) {
    const chem = (s.effectivePressureBar ?? s.currentPressureBar) - s.currentPressureBar;
    const safe = s.evaluation.pSafeBar;
    const target = Math.floor((safe - chem + 1e-6) * 10) / 10;
    if (target >= 1 && target <= s.evaluation.pBurstBar && target + chem >= safe * 0.9) {
      return experiment(edge, `气压滑条调至 ${target.toFixed(1)} bar，有效气压达到安全上限的 90% 且不爆瓶`);
    }
  }
  const failure = pending('disc_t1_first_fail');
  if (failure) return experiment(failure, '水量调到 0%、气压调到 1 bar，触发任意翻车称号');
  return `${diagnosis}可挑战个人纪录，重复实验不再发奖。`;
}

const PHASE_LABELS: Record<string, string> = {
  workshop: '工坊组装',
  launchpad: '发射台待命',
  flight: '飞行中',
  result: '落地结算',
};

const STABILITY_TEXT = {
  green: '绿灯 · 稳定',
  yellow: '黄灯 · 略飘/灵敏',
  red: '红灯 · 失稳翻车',
} as const;

export class GameUI {
  private readonly root: HTMLElement;
  private readonly actions: GameActions;
  private readonly workshopRocketRenderer = new RocketRenderer();

  private readonly workshopScreen: HTMLElement;
  private readonly stageScreen: HTMLElement;
  private readonly workshopCanvas: HTMLCanvasElement;
  private readonly workshopCtx: CanvasRenderingContext2D;
  readonly stage: CanvasStage;

  // Workshop refs
  private readonly moneyEl: HTMLElement;
  private readonly bestEl: HTMLElement;
  private readonly msProgressEl: HTMLElement;
  private readonly slotButtons = new Map<PartSlot, HTMLButtonElement>();
  private readonly partsListEl: HTMLElement;
  private readonly comMarkerEl: HTMLElement;
  private readonly copMarkerEl: HTMLElement;
  private readonly stabilityBadgeEl: HTMLElement;
  private readonly specMassEl: HTMLElement;
  private readonly specPressureEl: HTMLElement;
  private readonly specAvionicsEl: HTMLElement;

  // Stage / Launchpad / Flight refs
  private readonly hudPhaseEl: HTMLElement;
  private readonly hudDistanceEl: HTMLElement;
  private readonly hudAltitudeEl: HTMLElement;
  private readonly hudWindEl: HTMLElement;
  private readonly hudMoneyEl: HTMLElement;
  private readonly windToastEl: HTMLElement;
  private readonly launchpadDeckEl: HTMLElement;
  private readonly flightBottomEl: HTMLElement;
  private readonly controlsHintEl: HTMLElement;
  private readonly skipLandingBtn: HTMLButtonElement;
  private readonly backToWorkshopTopBtn: HTMLButtonElement;

  private readonly angleSlider: HTMLInputElement;
  private readonly angleValEl: HTMLElement;
  private readonly waterSlider: HTMLInputElement;
  private readonly waterValEl: HTMLElement;
  private readonly waterTipEl: HTMLElement;
  private readonly pressureSlider: HTMLInputElement;
  private readonly pressureValEl: HTMLElement;
  private readonly pressureTipEl: HTMLElement;
  private readonly pressureFillEl: HTMLElement;
  private readonly pressureSafeMarkEl: HTMLElement;
  private readonly pumpBtn: HTMLButtonElement;
  private readonly launchBtn: HTMLButtonElement;

  // Result modal refs
  private readonly resultOverlayEl: HTMLElement;
  private readonly resultDistanceEl: HTMLElement;
  private readonly resultTitleEl: HTMLElement;
  private readonly resultDiagnosisEl: HTMLElement;
  private readonly resultRewardEl: HTMLElement;
  private readonly resultMetaEl: HTMLElement;

  // Dirty-check keys to avoid unnecessary DOM rebuilds at 60fps
  private lastPartsRenderKey = '';
  private lastResultRef: unknown = null;
  private animTime = 0;

  // Keyboard pitch tracking
  private keyLeft = false;
  private keyRight = false;

  constructor(root: HTMLElement, actions: GameActions) {
    this.root = root;
    this.actions = actions;

    this.root.innerHTML = `
      <div class="app-root">
        <section class="workshop-screen" id="workshop-screen">
          <header class="top-bar">
            <div class="brand">
              <span>Bottle Rocket</span>
              <span class="brand-tag">水火箭实验手账</span>
            </div>
            <div class="stats-strip">
              <div class="stat-pill stat-money" id="ws-money">$10</div>
              <div class="stat-pill" id="ws-best">最佳 0.0m</div>
              <div class="stat-pill" id="ws-ms">地标 0/6</div>
              <button class="btn btn-sm" id="journal">📖 实验手账</button>
              <button class="btn btn-sm" id="mute">静音</button>
            </div>
          </header>
          <dialog id="book"><form method="dialog"><button class="btn btn-sm">关闭</button></form>
            <h2>实验手账</h2><div id="notes"></div>
            <button class="btn btn-sm" id="unpin">取消基准</button>
            <button class="btn btn-sm" id="btn-reset-save" type="button">重置存档</button>
          </dialog>

          <div class="workshop-body">
            <div class="workshop-left">
              <div class="slot-tabs" id="slot-tabs"></div>
              <button class="btn btn-sm" id="toggle-diy">手搓改装 · DIY</button>
              <div hidden id="diy"></div>
              <div class="parts-list" id="parts-list"></div>
            </div>

            <div class="workshop-right">
              <div class="preview-card" id="preview-card">
                <canvas class="preview-canvas" id="workshop-canvas"></canvas>
                <div class="stability-row">
                  <div class="stability-badge" data-testid="stability-badge" id="stability-badge"></div>
                </div>
                <div class="marker-tag marker-com" data-testid="com-marker" id="com-marker">重心 CoM</div>
                <div class="marker-tag marker-cop" data-testid="cop-marker" id="cop-marker">风压 CoP</div>
                <div class="legend-bar">
                  黄圈(重心) 在 蓝羽(风压) 前面，像羽毛球一样头重尾轻才不打转！
                </div>
              </div>

              <div class="workshop-footer">
                <div class="spec-grid">
                  <div><span class="spec-label">空重</span><span id="spec-mass">0g</span></div>
                  <div><span class="spec-label">耐压</span><span id="spec-pressure">3.5 / 4.8 bar</span></div>
                  <div><span class="spec-label">空控</span><span id="spec-avionics">无</span></div>
                </div>
                <button class="btn btn-primary" data-testid="btn-to-launchpad" id="btn-to-launchpad" type="button">
                  前往发射台 →
                </button>
              </div>
            </div>
          </div>
        </section>

        <section class="stage-screen hidden" id="stage-screen">
          <canvas class="stage-canvas" id="stage-canvas"></canvas>

          <div class="hud-top">
            <div class="hud-group">
              <div class="hud-chip" data-testid="hud-phase" id="hud-phase">发射台待命</div>
              <div class="hud-chip" data-testid="hud-distance" id="hud-distance">距离 0.0 m</div>
              <div class="hud-chip" data-testid="hud-altitude" id="hud-altitude">高度 0.0 m</div>
              <div class="hud-chip" data-testid="hud-wind" id="hud-wind">风速 0.0 m/s</div>
            </div>
            <div class="hud-group">
              <div class="hud-chip" id="hud-money">$10</div>
              <button class="btn btn-sm" id="btn-top-workshop" type="button">← 回工坊</button>
            </div>
          </div>

          <div class="wind-toast hidden" id="wind-toast">
            <span>起风了！注意发射台风向袋</span>
            <button class="btn btn-sm" id="btn-dismiss-wind" type="button">知道了</button>
          </div>

          <div class="launchpad-deck" id="launchpad-deck">
            <div class="slider-row">
              <div class="slider-head">
                <span>发射仰角（可拖拽箭体）</span>
                <span id="angle-val">45°</span>
              </div>
              <input type="range" min="15" max="85" step="1" value="45" data-testid="slider-angle" id="slider-angle" />
            </div>

            <div class="slider-row">
              <div class="slider-head">
                <span>注水量 <select aria-label="工质" id="fluid"></select></span>
                <span id="water-val">35%</span>
              </div>
              <input type="range" min="0" max="80" step="1" value="35" data-testid="slider-water" id="slider-water" />
              <div class="slider-tip" id="water-tip">推力均衡区间</div>
            </div>

            <div class="slider-row">
              <div class="slider-head">
                <span>目标气压</span>
                <span id="pressure-val">3.5 bar</span>
              </div>
              <input type="range" min="1.0" max="4.8" step="0.1" value="3.5" data-testid="slider-pressure" id="slider-pressure" />
              <div class="pressure-meter">
                <div class="pressure-safe-mark" id="pressure-safe-mark"></div>
                <div class="pressure-fill" id="pressure-fill"></div>
              </div>
              <div class="slider-tip" id="pressure-tip">安全气压</div>
            </div>

            <div class="launchpad-actions">
              <button class="btn" data-testid="btn-pump" id="btn-pump" type="button">打气 [P]</button>
              <button class="btn btn-primary" data-testid="btn-launch" id="btn-launch" type="button">点火发射 [Space]</button>
            </div>
          </div>

          <div class="flight-bottom hidden" id="flight-bottom">
            <div class="controls-hint hidden" data-testid="hud-controls-hint" id="hud-controls-hint"></div>
            <button class="btn btn-sm" data-testid="btn-skip-landing" id="btn-skip-landing" type="button">立即结算</button>
          </div>

          <div class="result-overlay hidden" id="result-overlay">
            <div class="result-card">
              <div class="result-distance" data-testid="result-distance" id="result-distance">0.0 m</div>
              <div class="result-title" data-testid="result-title" id="result-title">初出茅庐</div>
              <div class="result-diagnosis" data-testid="result-diagnosis" id="result-diagnosis"></div>
              <div class="result-reward" data-testid="result-reward" id="result-reward"></div>
              <div class="result-meta" id="result-meta"></div>
              <div id="stamp"></div><div class="result-actions">
                <button class="btn" id="pin">📌 钉为基准</button>
                <button class="btn btn-primary" data-testid="btn-retry" id="btn-retry" type="button">一键再发 [Space]</button>
                <button class="btn" data-testid="btn-workshop" id="btn-workshop" type="button">回工坊改装</button>
              </div>
            </div>
          </div>
        </section>
      </div>
    `;

    const q = <T extends HTMLElement>(id: string): T => {
      const el = this.root.querySelector<T>(`#${id}`);
      if (!el) throw new Error(`Missing UI element #${id}`);
      return el;
    };

    this.workshopScreen = q('workshop-screen');
    this.stageScreen = q('stage-screen');
    this.workshopCanvas = q<HTMLCanvasElement>('workshop-canvas');
    const wCtx = this.workshopCanvas.getContext('2d');
    if (!wCtx) throw new Error('Failed to get workshop canvas context');
    this.workshopCtx = wCtx;
    this.stage = new CanvasStage(q<HTMLCanvasElement>('stage-canvas'), actions);

    this.moneyEl = q('ws-money');
    this.bestEl = q('ws-best');
    this.msProgressEl = q('ws-ms');
    this.partsListEl = q('parts-list');
    this.comMarkerEl = q('com-marker');
    this.copMarkerEl = q('cop-marker');
    this.stabilityBadgeEl = q('stability-badge');
    this.specMassEl = q('spec-mass');
    this.specPressureEl = q('spec-pressure');
    this.specAvionicsEl = q('spec-avionics');

    this.hudPhaseEl = q('hud-phase');
    this.hudDistanceEl = q('hud-distance');
    this.hudAltitudeEl = q('hud-altitude');
    this.hudWindEl = q('hud-wind');
    this.hudWindEl.classList.toggle('hidden', !gameplay.dynamicEnvironment);
    this.msProgressEl.classList.toggle('hidden', !gameplay.dynamicEnvironment);
    this.hudMoneyEl = q('hud-money');
    this.windToastEl = q('wind-toast');
    this.launchpadDeckEl = q('launchpad-deck');
    this.flightBottomEl = q('flight-bottom');
    this.controlsHintEl = q('hud-controls-hint');
    this.skipLandingBtn = q<HTMLButtonElement>('btn-skip-landing');
    this.backToWorkshopTopBtn = q<HTMLButtonElement>('btn-top-workshop');

    this.angleSlider = q<HTMLInputElement>('slider-angle');
    this.angleValEl = q('angle-val');
    this.waterSlider = q<HTMLInputElement>('slider-water');
    this.waterValEl = q('water-val');
    this.waterTipEl = q('water-tip');
    this.pressureSlider = q<HTMLInputElement>('slider-pressure');
    this.pressureValEl = q('pressure-val');
    this.pressureTipEl = q('pressure-tip');
    this.pressureFillEl = q('pressure-fill');
    this.pressureSafeMarkEl = q('pressure-safe-mark');
    this.pumpBtn = q<HTMLButtonElement>('btn-pump');
    this.launchBtn = q<HTMLButtonElement>('btn-launch');

    this.resultOverlayEl = q('result-overlay');
    this.resultDistanceEl = q('result-distance');
    this.resultTitleEl = q('result-title');
    this.resultDiagnosisEl = q('result-diagnosis');
    this.resultRewardEl = q('result-reward');
    this.resultMetaEl = q('result-meta');

    this.buildSlotTabs(q('slot-tabs'));
    this.bindEvents();
    const panel = q('diy');
    q('toggle-diy').onclick = () => {
      panel.hidden = !panel.hidden;
      this.partsListEl.classList.toggle('hidden', !panel.hidden);
      q('toggle-diy').textContent = panel.hidden ? '手搓改装 · DIY' : '返回部件商店';
    };
    panel.oninput = e => {
      const el = e.target as HTMLInputElement;
      const value = el.type === 'checkbox' ? el.checked : el.value === '' ? null : Number(el.value);
      this.actions.setDiyConfig?.({ [el.name]: value });
    };
    const fluid = q<HTMLSelectElement>('fluid');
    for (const p of PROPELLANTS) fluid.add(new Option(p.name, p.id));
    fluid.onchange = () => this.actions.setDiyConfig?.({propellantId: fluid.value as DiyConfig['propellantId']});
    q('pin').onclick = () => {
      this.actions.pinLastFlight?.();
      q('pin').textContent = '📌 已钉为基准';
    };
    q('journal').onclick = () => q<HTMLDialogElement>('book').showModal();
    q('unpin').onclick = () => this.actions.clearPinnedFlight?.();

  }

  private buildSlotTabs(container: HTMLElement): void {
    container.innerHTML = '';
    for (const slot of SLOT_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot-tab';
      btn.dataset.testid = `slot-${slot}`;
      btn.textContent = SLOT_LABELS[slot];
      btn.addEventListener('click', () => this.actions.selectSlot(slot));
      container.appendChild(btn);
      this.slotButtons.set(slot, btn);
    }
  }

  private bindEvents(): void {
    this.root
      .querySelector('#btn-to-launchpad')
      ?.addEventListener('click', () => this.actions.goToLaunchpad());
    this.root
      .querySelector('#btn-top-workshop')
      ?.addEventListener('click', () => this.actions.goToWorkshop());
    this.root
      .querySelector('#btn-workshop')
      ?.addEventListener('click', () => this.actions.goToWorkshop());
    this.root
      .querySelector('#btn-retry')
      ?.addEventListener('click', () => this.actions.retry());
    this.root
      .querySelector('#btn-dismiss-wind')
      ?.addEventListener('click', () => this.actions.dismissWindNotice());
    this.root
      .querySelector('#btn-reset-save')
      ?.addEventListener('click', () => this.actions.resetSave());

    this.angleSlider.addEventListener('input', () => {
      this.actions.setAngle(Number(this.angleSlider.value));
    });
    this.waterSlider.addEventListener('input', () => {
      this.actions.setFillRatio(Number(this.waterSlider.value) / 100);
    });
    this.pressureSlider.addEventListener('input', () => {
      this.actions.setTargetPressure(Number(this.pressureSlider.value));
    });

    this.pumpBtn.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      this.pumpBtn.setPointerCapture(e.pointerId);
      this.stage.pad.startPump('button');
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.pumpBtn.addEventListener(event, () => this.stage.pad.stopPump('button'));
    }
    this.pumpBtn.addEventListener('click', e => {
      if (e.detail === 0) this.actions.pumpOnce();
    });
    this.launchBtn.addEventListener('click', () => this.actions.startLaunch(false));
    this.skipLandingBtn.addEventListener('click', () => this.actions.skipLanding());

    const syncPitch = () => {
      const val = (this.keyLeft ? 1 : 0) - (this.keyRight ? 1 : 0);
      this.actions.setPitchInput(val as -1 | 0 | 1);
    };

    window.addEventListener('keydown', (e) => {
      if (this.root.querySelector('dialog[open]')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          this.actions.triggerSpace();
        }
      } else if (e.code === 'KeyP') {
        if (!e.repeat) {
          this.stage.pad.startPump('keyboard');
        }
      } else if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        this.keyLeft = true;
        syncPitch();
      } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        this.keyRight = true;
        syncPitch();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyP') this.stage.pad.stopPump('keyboard');
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        this.keyLeft = false;
        syncPitch();
      } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        this.keyRight = false;
        syncPitch();
      }
    });

    window.addEventListener('blur', () => {
      this.keyLeft = false;
      this.keyRight = false;
      this.actions.setPitchInput(0);
    });
  }

  render(snapshot: SimSnapshot, dt: number): void {
    this.animTime += dt;

    const inWorkshop = snapshot.phase === 'workshop';
    this.workshopScreen.classList.toggle('hidden', !inWorkshop);
    this.stageScreen.classList.toggle('hidden', inWorkshop);

    if (inWorkshop) {
      this.stage.pad.cancel();
      this.renderWorkshop(snapshot);
    } else {
      this.stage.render(snapshot, dt);
      this.renderStageHUD(snapshot);
    }
  }

  private labKey = '';
  private renderLab(s: SimSnapshot): void {
    const {weather:w, diy:d, diyUnlocks:u, economy:e} = s;
    if (!w || !d || !u) return;
    const key = JSON.stringify([w,d,u,s.loadout.nozzle,e.launchCount,e.weatherWindowRemaining,s.pinnedExperiment?.id,s.nextWeatherHint]);
    if (key === this.labKey) return;
    this.labKey = key;
    const icon = {clear_hot:'☀️', drizzle:'🌧️', cloudy_shear:'🌬️', standard_calm:'🌤️'};
    const left = Math.min(3, Math.max(0,e.weatherWindowRemaining ?? 3));
    this.msProgressEl.textContent = `${icon[w.kind]} ${'●'.repeat(left)}${'○'.repeat(3-left)} → ${icon[s.nextWeatherHint ?? w.kind]}`;
    this.msProgressEl.title = `${w.label} · ${w.tempC.toFixed(1)}℃ · ${w.pAmbHpa.toFixed(0)} hPa · 地面/高空 ${w.windGroundMs.toFixed(1)}/${w.windUpperMs.toFixed(1)} m/s · 阵风 ±${w.gustAmpMs.toFixed(1)} m/s`;
    const panel = this.root.querySelector<HTMLElement>('#diy')!;
    const group = [u.nozzleBore,u.finTrim,s.loadout.nozzle].join('/');
    if (panel.dataset.group !== group) {
      panel.dataset.group = group;
      const slider = (key:keyof DiyConfig, name:string,min:number,max:number,step:number) =>
        `<label>${name}<input type="range" name="${key}" min="${min}" max="${max}" step="${step}"><output></output></label>`;
      const choice = (key:keyof DiyConfig,name:string,values:readonly (number|null)[]) =>
        `<label>${name}<select name="${key}">${values.map(v=>`<option value="${v ?? ''}">${v ?? '原装'}</option>`).join('')}</select></label>`;
      panel.innerHTML = slider('ballastMassKg','配重 g',0,.05,.005) + slider('ballastS','轴向位置',.15,.95,.01)
        + choice('tapeWraps','加固层数',[0,1,2]) + '<label>防水封边<input name="waterproofTape" type="checkbox"></label>'
        + (u.nozzleBore ? choice('nozzleBoreMm','钻孔 mm',[null,...DIY_BOUNDS.nozzleBore.optionsMm.filter(n=>n <= (s.resolvedLoadout.nozzle.boreMaxMm ?? 14))]) : '<p>25 m 解锁钻孔与发射台工质</p>')
        + (u.finTrim ? choice('finScale','尾翼倍率',DIY_BOUNDS.fin.scaleOptions) + slider('wingIncDeg','安装角 °',0,4,.1)
          + slider('trimDeg','微配平 °',-1.5,1.5,.1) + choice('launchRailLengthM','导轨 m',DIY_BOUNDS.launchRail.optionsM) : '<p>60 m 解锁尾翼剪裁、配平和导轨</p>');
    }
    panel.querySelectorAll<HTMLInputElement>('input,select').forEach(el=>{
      const v = d[el.name as keyof DiyConfig];
      if (typeof v === 'boolean') el.checked = v;
      else el.value = String(v ?? '');
      if (el.nextElementSibling) el.nextElementSibling.textContent = el.name === 'ballastMassKg' ? String(Math.round(Number(v)*1000)) : el.value;
    });
    this.root.querySelector('#notes')!.textContent = [
      `地标 ${e.reachedMilestones.length}/6 · 水量组 ${s.waterBuckets?.length}/3 · ${s.pinnedExperiment?.label ?? '基准未设置'}`,
      ...(s.recentNotebook ?? []).map(n=>`#${n.launchNo}  ${n.xFinal.toFixed(1)} m · ${n.title} · ${n.peakQ.toFixed(0)} Pa`),
      '', ...DISCOVERIES.map(x=>`${e.claimedDiscoveries?.includes(x.id)?'✓':'○'} ${x.title}  $${x.reward} · ${x.unlockHwmM} m 解锁 · ${x.hint}`)
    ].join('\n');
  }

  private renderWorkshop(snapshot: SimSnapshot): void {
    const { economy, evaluation, resolvedLoadout, activeSlot } = snapshot;

    this.moneyEl.textContent = `$${economy.money}`;
    this.bestEl.textContent = `最佳 ${economy.bestDistance.toFixed(1)}m`;
    this.renderLab(snapshot);

    // Slot tabs highlight
    for (const [slot, btn] of this.slotButtons) {
      btn.classList.toggle('active', slot === activeSlot);
    }

    // Rebuild part cards only when relevant state changes
    const renderKey = [
      activeSlot,
      economy.money,
      economy.unlockedIds.join(','),
      JSON.stringify(snapshot.loadout),
    ].join('|');

    if (renderKey !== this.lastPartsRenderKey) {
      this.lastPartsRenderKey = renderKey;
      this.renderPartsList(snapshot);
    }

    // Stability badge
    const evalShown = snapshot.hoverEvaluation ?? evaluation;
    const isHover = Boolean(snapshot.hoverEvaluation);
    this.stabilityBadgeEl.className = `stability-badge stability-${evalShown.stability}`;
    this.stabilityBadgeEl.textContent = `${isHover ? '[预览] ' : ''}${
      STABILITY_TEXT[evalShown.stability]
    } (SM ${evalShown.sm >= 0 ? '+' : ''}${evalShown.sm.toFixed(2)})`;

    // Footer specs
    this.specMassEl.textContent = `${Math.round(evalShown.dryMass * 1000)}g`;
    this.specPressureEl.textContent = `${evalShown.pSafeBar.toFixed(2)} / ${evalShown.pBurstBar.toFixed(2)} bar`;
    this.specAvionicsEl.textContent = resolvedLoadout.avionics.name;

    // Render blueprint canvas & position CoM/CoP DOM markers
    const rect = this.workshopCanvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    if (
      this.workshopCanvas.width !== Math.floor(w * dpr) ||
      this.workshopCanvas.height !== Math.floor(h * dpr)
    ) {
      this.workshopCanvas.width = Math.floor(w * dpr);
      this.workshopCanvas.height = Math.floor(h * dpr);
    }
    this.workshopCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { comPx, copPx } = this.workshopRocketRenderer.drawWorkshopPreview(
      this.workshopCtx,
      snapshot,
      w,
      h,
      this.animTime
    );

    this.comMarkerEl.style.left = `${Math.round(comPx.x)}px`;
    this.comMarkerEl.style.top = `${Math.round(comPx.y)}px`;
    this.copMarkerEl.style.left = `${Math.round(copPx.x)}px`;
    this.copMarkerEl.style.top = `${Math.round(copPx.y)}px`;
  }

  private renderPartsList(snapshot: SimSnapshot): void {
    const parts = PARTS_BY_SLOT[snapshot.activeSlot];
    const unlocked = new Set(snapshot.economy.unlockedIds);
    const equippedId = snapshot.loadout[snapshot.activeSlot];

    this.partsListEl.innerHTML = '';

    for (const part of parts) {
      const isOwned = unlocked.has(part.id);
      const isEquipped = equippedId === part.id;
      const canAfford = snapshot.economy.money >= part.price;

      const card = document.createElement('div');
      card.className = `part-card${isEquipped ? ' equipped' : ''}${
        !isOwned && !canAfford ? ' locked-poor' : ''
      }`;
      card.dataset.testid = `part-${part.id}`;

      const badgeClass = isEquipped
        ? 'equipped'
        : isOwned
          ? 'owned'
          : 'buyable';
      const badgeText = isEquipped
        ? '已装备'
        : isOwned
          ? '点击装备'
          : canAfford
            ? `购买 $${part.price}`
            : `需 $${part.price}`;

      card.innerHTML = `
        <div class="part-header">
          <span class="part-name">${part.name}</span>
          <span class="part-badge ${badgeClass}">${badgeText}</span>
        </div>
        <div class="part-desc">${part.description}</div>
        <div class="part-stats">${this.formatPartStats(part)}</div>
      `;

      card.addEventListener('mouseenter', () => this.actions.setHoverPart(part.id));
      card.addEventListener('mouseleave', () => this.actions.setHoverPart(null));
      card.addEventListener('click', () => {
        if (isOwned) {
          this.actions.equipPart(part.id);
        } else if (canAfford) {
          this.actions.buyPart(part.id);
        }
      });

      this.partsListEl.appendChild(card);
      if (isOwned && part.price > 0) {
        const refund = document.createElement('button');
        refund.className = 'btn btn-sm';
        refund.textContent = `退换退款 · ${part.name} +$${part.price}`;
        refund.onclick = () => this.actions.refundPart?.(part.id);
        this.partsListEl.appendChild(refund);
      }
    }
  }

  private formatPartStats(part: AnyPart): string {
    const chips: string[] = [`质量 ${Math.round(part.mass * 1000)}g`];
    switch (part.slot) {
      case 'bottle':
        chips.push(`容积 ${part.volumeL}L`);
        chips.push(`安全 ${part.pSafeBar} bar`);
        chips.push(`爆瓶 ${part.pBurstBar} bar`);
        break;
      case 'nose':
        chips.push(`阻力 ${part.cdMod >= 0 ? '+' : ''}${Math.round(part.cdMod * 100)}%`);
        chips.push(`压心 ${part.copShift >= 0 ? '+' : ''}${part.copShift.toFixed(2)}`);
        break;
      case 'fins':
        chips.push(`稳定面 ${(part.areaFin * 10000).toFixed(0)}cm²`);
        if (part.areaWing > 0) chips.push(`翼面 ${(part.areaWing * 10000).toFixed(0)}cm²`);
        chips.push(
          Number.isFinite(part.qBreak) ? `耐压 ${part.qBreak}Pa` : '无断翼'
        );
        break;
      case 'nozzle':
        chips.push(`口径 ${part.diameterMm}mm`);
        chips.push(`漏气 ${Math.round(part.leakLoss * 100)}%`);
        if (part.thrustBoost > 1) {
          const label = part.thrustBoost >= 1.15 ? '爆发' : '推力';
          chips.push(`${label} +${Math.round((part.thrustBoost - 1) * 100)}%`);
        }
        break;
      case 'avionics':
        if (part.hasPitchControl) chips.push('A/D 控姿');
        if (part.gyroDamping > 0) chips.push(`阻尼 ${part.gyroDamping}`);
        if (part.activeTrimDragFactor < 1) {
          chips.push(`配平减阻 -${Math.round((1 - part.activeTrimDragFactor) * 100)}%`);
        }
        if (part.glideArBonus > 1) {
          chips.push(`滑翔增效 +${Math.round((part.glideArBonus - 1) * 100)}%`);
        }
        if (part.hasStage2) chips.push('Space 二段滑翔');
        break;
    }
    return chips.map((c) => `<span class="part-stat-chip">${c}</span>`).join('');
  }

  private renderStageHUD(snapshot: SimSnapshot): void {
    const { phase, resolvedLoadout, launchParams } = snapshot;

    this.hudPhaseEl.textContent = PHASE_LABELS[phase] ?? phase;
    this.hudDistanceEl.textContent = `距离 ${snapshot.x.toFixed(1)} m`;
    this.hudAltitudeEl.textContent = `高度 ${Math.max(0, snapshot.y).toFixed(1)} m`;

    const w = snapshot.windSpeed;
    const windLabel =
      Math.abs(w) < 0.05
        ? '无风 0.0 m/s'
        : w > 0
          ? `顺风 → +${w.toFixed(1)} m/s`
          : `逆风 ← ${w.toFixed(1)} m/s`;
    this.hudWindEl.textContent = `风速 ${windLabel}`;
    this.hudMoneyEl.hidden = phase !== 'flight';
    this.hudMoneyEl.textContent = `$${snapshot.economy.money}`;

    this.windToastEl.classList.toggle('hidden', !snapshot.windNoticePending);
    this.backToWorkshopTopBtn.classList.toggle('hidden', phase === 'flight');

    // Launchpad deck visibility & slider sync
    const isPad = phase === 'launchpad';
    this.launchpadDeckEl.classList.toggle('hidden', !isPad);
    if (isPad) {
      const bottle = snapshot.evaluation;
      const fluid = this.root.querySelector<HTMLSelectElement>('#fluid')!;
      fluid.disabled = !snapshot.diyUnlocks?.propellant || snapshot.isQuickPumping;
      fluid.value = snapshot.diy?.propellantId ?? 'prop_water';
      const chem = (snapshot.effectivePressureBar ?? snapshot.currentPressureBar) - snapshot.currentPressureBar;
      this.angleSlider.value = String(Math.round(launchParams.angleDeg));
      this.angleValEl.textContent = `${Math.round(launchParams.angleDeg)}°`;

      const fillPct = Math.round(launchParams.fillRatio * 100);
      this.waterSlider.value = String(fillPct);
      this.waterValEl.textContent = `${fillPct}%`;
      if (fillPct < 10) {
        this.waterTipEl.textContent = '水量偏少：容易“放了个响屁”';
        this.waterTipEl.className = 'slider-tip warn';
      } else if (fillPct > 60) {
        this.waterTipEl.textContent = '水量过满：压缩空气不足易变铅球';
        this.waterTipEl.className = 'slider-tip warn';
      } else {
        this.waterTipEl.textContent = '推荐水量区间（25%~45% 最佳）';
        this.waterTipEl.className = 'slider-tip good';
      }

      this.pressureSlider.min = '1.0';
      this.pressureSlider.max = String(Math.ceil(bottle.pBurstBar * 10) / 10);
      this.pressureSlider.value = launchParams.targetPressureBar.toFixed(1);
      const shownP = chem + (snapshot.isQuickPumping
        ? snapshot.currentPressureBar
        : launchParams.targetPressureBar);
      this.pressureValEl.textContent = `${chem > 0 ? "含+" + chem.toFixed(1) + " " : ""}${shownP.toFixed(1)} / ${bottle.pBurstBar.toFixed(2)} bar`;

      const span = Math.max(0.1, bottle.pBurstBar - 1.0);
      const safePct = ((bottle.pSafeBar - 1.0) / span) * 100;
      const curPct = Math.min(100, Math.max(0, ((shownP - 1.0) / span) * 100));
      const inRed = shownP > bottle.pSafeBar;
      this.pressureSafeMarkEl.style.left = `${safePct.toFixed(1)}%`;
      this.pressureFillEl.style.width = `${curPct.toFixed(1)}%`;
      this.pressureFillEl.classList.toggle('red-zone', inRed);

      if (inRed) {
        const over = Math.min(
          1,
          (shownP - bottle.pSafeBar) / Math.max(0.01, bottle.pBurstBar - bottle.pSafeBar)
        );
        const burstPct = Math.round(over * over * 100);
        this.pressureTipEl.textContent = `红区超压警告！发射爆瓶风险 ${burstPct}%${
          resolvedLoadout.bottle.canSplit ? ' + 腰斩风险' : ''
        }`;
        this.pressureTipEl.className = 'slider-tip warn';
      } else {
        this.pressureTipEl.textContent = `安全气压上限 ${bottle.pSafeBar.toFixed(2)} bar（零爆瓶）`;
        this.pressureTipEl.className = 'slider-tip good';
      }

      this.pumpBtn.disabled = snapshot.isQuickPumping;
      this.launchBtn.disabled = snapshot.isQuickPumping;
      this.launchBtn.textContent = snapshot.isQuickPumping
        ? '快速增压中...'
        : '点火发射 [Space]';
    }

    // Flight controls hint & skip landing button
    const isFlight = phase === 'flight';
    this.flightBottomEl.classList.toggle('hidden', !isFlight);
    if (isFlight) {
      const av = resolvedLoadout.avionics;
      const hints: string[] = [];
      if (av.hasPitchControl) {
        hints.push(
          snapshot.lowAirspeedControl
            ? 'A / D 俯仰控姿（空速低，舵效微弱）'
            : 'A / D 抬头 / 压头'
        );
      }
      if (av.hasStage2 && !snapshot.stageDeployed && !snapshot.finBroken) {
        if (snapshot.canDeployStage2) {
          const inApex = Math.abs(snapshot.vy) <= 5.0;
          hints.push(
            inApex
              ? '按 [Space] 触发 Perfect Deploy！'
              : '按 [Space] 展开二段滑翔翼'
          );
        } else {
          hints.push('推力结束后可按 [Space] 展开滑翔翼');
        }
      } else if (av.hasStage2 && snapshot.stageDeployed) {
        hints.push(
          snapshot.stageDeployPerfect
            ? '二段滑翔已完美展开！A/D 控攻角防失速'
            : '二段滑翔已展开！A/D 控攻角防失速'
        );
      }
      if (snapshot.stalling) {
        hints.push('失速警告！按 D 压头提速');
      }

      if (hints.length > 0) {
        this.controlsHintEl.classList.remove('hidden');
        this.controlsHintEl.classList.toggle('stage-ready', snapshot.canDeployStage2);
        this.controlsHintEl.textContent = hints.join(' · ');
      } else {
        this.controlsHintEl.classList.add('hidden');
        this.controlsHintEl.textContent = '';
      }
    }

    // Result overlay
    const isResult = phase === 'result' && Boolean(snapshot.lastResult);
    this.resultOverlayEl.classList.toggle('hidden', !isResult);
    if (isResult && snapshot.lastResult && snapshot.lastResult !== this.lastResultRef) {
      this.lastResultRef = snapshot.lastResult;
      const r = snapshot.lastResult;
      this.resultDistanceEl.textContent = `${r.xFinal.toFixed(1)} m${
        r.isNewRecord ? '  ★ 新纪录' : ''
      }`;
      this.resultTitleEl.textContent = r.title;
      this.resultTitleEl.className = `result-title${r.isFailure ? ' failure' : ''}`;
      this.resultDiagnosisEl.textContent = [resultAdvice(snapshot, r), r.pinComparison?.summaryText].filter(Boolean).join(' · ');
      const pin = this.root.querySelector<HTMLButtonElement>('#pin')!;
      pin.disabled = !snapshot.canPinLastFlight;
      pin.textContent = '📌 钉为基准';

      const rb = r.rewardBreakdown;
      const parts: string[] = [];
      if (rb.distanceReward > 0) parts.push(`射程奖 +$${rb.distanceReward}`);
      if (rb.recordReward > 0) parts.push(`破纪录 +$${rb.recordReward}`);
      if (rb.milestoneReward > 0) {
        const names = r.newMilestones.map((m) => m.name).join('、');
        parts.push(`首通地标(${names}) +$${rb.milestoneReward}`);
      }
      const stamp = this.root.querySelector<HTMLElement>('#stamp')!;
      stamp.textContent = rb.newDiscoveries?.map(d => d.title).join(' · ') ?? '';
      if (stamp.textContent) {
        parts.push(`新发现 +$${rb.discoveryReward}`);
        stamp.animate([{opacity:1, transform:'scale(1.25)'},{opacity:0}], {duration:350});
      }
      if (parts.length === 0) parts.push('本次无额外经费');

      this.resultRewardEl.innerHTML = `
        <div class="result-reward-total">获得经费 +$${rb.total}</div>
        <div>${parts.join(' · ')}</div>
      `;

      this.resultMetaEl.textContent = `峰值高度 ${r.peakAltitude.toFixed(
        1
      )}m · 峰值速度 ${r.peakSpeed.toFixed(1)}m/s · 峰值动压 ${Math.round(
        r.peakQ
      )}Pa · 时长 ${r.flightTime.toFixed(1)}s`;
    }
  }
}
