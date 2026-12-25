export type PartSlot = 'bottle' | 'nose' | 'fins' | 'nozzle' | 'avionics';

export type PartMaterial = 'pet' | 'paper' | 'foam' | 'balsa' | 'plastic' | 'metal';

export interface PartBase {
  readonly id: string;
  readonly slot: PartSlot;
  readonly name: string;
  readonly price: number;
  readonly mass: number; // kg
  readonly material?: PartMaterial;
  readonly description: string;
}

export interface BottleAnchors {
  readonly nose: number;
  readonly fin: number;
  readonly nozzle: number;
  readonly avionics: number;
}

export interface BottlePart extends PartBase {
  readonly slot: 'bottle';
  readonly volumeL: number; // liters
  readonly lengthM: number; // L_phys (m)
  readonly diameterM: number; // outer diameter D (m)
  readonly pSafeBar: number; // gauge pressure safe upper bound (bar)
  readonly pBurstBar: number; // gauge pressure guaranteed burst (bar)
  readonly cd0: number; // baseline axial drag coefficient
  readonly waterRange: readonly [number, number]; // [s_water_min, s_water_max]
  readonly anchors: BottleAnchors;
  readonly canSplit: boolean; // true for bottle_double
}

export interface NosePart extends PartBase {
  readonly slot: 'nose';
  readonly cdMod: number; // multiplicative Cd modifier: Cd0 * (1 + cdMod)
  readonly copShift: number; // shift to body CoP along normalized axis s
  readonly fragile: boolean; // triggers visual nose_crumple on steep bury
}

export interface FinsPart extends PartBase {
  readonly slot: 'fins';
  readonly areaFin: number; // stabilizing fin area A_fin (m^2), acts at s = 0.08
  readonly areaWing: number; // lifting wing area A_wing (m^2), acts at s = 0.38
  readonly qBreak: number; // lateral dynamic pressure snap threshold (Pa), Infinity if unbreakable
  readonly arEff: number; // effective aspect ratio for induced drag
}

export interface NozzlePart extends PartBase {
  readonly slot: 'nozzle';
  readonly diameterMm: number; // inner nozzle diameter (mm)
  readonly boreMinMm?: number; // DIY drillable minimum bore (mm)
  readonly boreMaxMm?: number; // DIY drillable maximum bore (mm)
  readonly leakLoss: number; // pressure loss fraction (0..1)
  readonly thrustBoost: number; // thrust multiplier
}

export interface AvionicsPart extends PartBase {
  readonly slot: 'avionics';
  readonly hasPitchControl: boolean;
  readonly hasStage2: boolean;
  readonly ctrlTorqueBase: number; // N*m constant torque (gyro / stage2)
  readonly ctrlTorqueQ: number; // N*m per Pa dynamic pressure
  readonly gyroDamping: number; // extra angular velocity damping (1/s)
  readonly activeTrimDragFactor: number; // parasitic drag multiplier from active gyro trim (1.0 = none)
  readonly glideArBonus: number; // multiplicative AR_eff boost for non-stage2 wings (1.0 = none)
  readonly stage2AreaWing: number; // added wing area upon deploy (m^2)
  readonly stage2AreaCap: number; // max combined wing area (m^2)
  readonly stage2ArEff: number; // AR_eff on normal deploy
  readonly stage2ArEffPerfect: number; // AR_eff on apex Perfect Deploy
}

export type AnyPart = BottlePart | NosePart | FinsPart | NozzlePart | AvionicsPart;

export interface Loadout {
  bottle: string;
  nose: string;
  fins: string;
  nozzle: string;
  avionics: string;
}

export interface ResolvedLoadout {
  readonly bottle: BottlePart;
  readonly nose: NosePart;
  readonly fins: FinsPart;
  readonly nozzle: NozzlePart;
  readonly avionics: AvionicsPart;
}

export interface LaunchParams {
  angleDeg: number; // [15, 85]
  fillRatio: number; // [0, 0.80]
  targetPressureBar: number; // [1.0, bottle.pBurstBar]
}

export type SimPhase = 'workshop' | 'launchpad' | 'flight' | 'result';

export type FlightStage =
  | 'idle'
  | 'water_thrust'
  | 'air_tail'
  | 'coasting'
  | 'landing'
  | 'settled'
  | 'burst';

export type StabilityLevel = 'green' | 'yellow' | 'red';

export type SettleReason = 'stopped' | 'timeout' | 'burst' | 'skipped' | 'buried';

export type GameEvent =
  | {
      type: 'pressurize_step';
      time: number;
      pressureBar: number;
      inRedZone: boolean;
    }
  | {
      type: 'pressurize_warning';
      time: number;
      pressureBar: number;
      overRatio: number;
    }
  | {
      type: 'ignition';
      time: number;
      x: number;
      y: number;
      pressureBar: number;
      fillRatio: number;
      angleDeg: number;
    }
  | {
      type: 'water_empty';
      time: number;
      x: number;
      y: number;
      residualPressurePa: number;
    }
  | {
      type: 'air_tail_end';
      time: number;
      x: number;
      y: number;
      speed: number;
    }
  | {
      type: 'burst';
      time: number;
      x: number;
      y: number;
      pressureBar: number;
      overRatio: number;
      noseLaunchVx: number;
      noseLaunchVy: number;
    }
  | {
      type: 'bottle_split';
      time: number;
      x: number;
      y: number;
      vx: number;
      vy: number;
      theta: number;
      omega: number;
    }
  | {
      type: 'fin_snap';
      time: number;
      x: number;
      y: number;
      qLat: number;
      qBreak: number;
      finId: string;
    }
  | {
      type: 'stage_deploy';
      time: number;
      x: number;
      y: number;
      vy: number;
      perfect: boolean;
    }
  | {
      type: 'stall_state';
      time: number;
      stalling: boolean;
      alphaDeg: number;
    }
  | {
      type: 'bounce';
      time: number;
      x: number;
      impactSpeed: number;
      impactAngleDeg: number;
      bounceCount: number;
    }
  | {
      type: 'nose_crumple';
      time: number;
      x: number;
      impactSpeed: number;
      noseId: string;
    }
  | {
      type: 'cross_best_record';
      time: number;
      x: number;
      prevBest: number;
    }
  | {
      type: 'milestone_passed';
      time: number;
      milestoneId: string;
      distance: number;
      name: string;
    }
  | {
      type: 'settle';
      time: number;
      xFinal: number;
      reason: SettleReason;
    }
  | {
      type: 'thermal_enter';
      time: number;
      x: number;
      y: number;
      updraftMs: number;
    }
  | {
      type: 'thermal_exit';
      time: number;
      x: number;
      y: number;
      totalGainM: number;
    }
  | {
      type: 'paper_wet_warning';
      time: number;
      wetness: number;
      qBreakEff: number;
    }
  | {
      type: 'chem_foam_surge';
      time: number;
      pressureBar: number;
    }
  | {
      type: 'discovery_unlocked';
      time: number;
      discoveryId: string;
      title: string;
      reward: number;
    };

// === v1.5 Propellant Catalog ===
export type PropellantId =
  | 'prop_water'
  | 'prop_brine'
  | 'prop_soap'
  | 'prop_syrup'
  | 'prop_cola_mentos';

export interface PropellantDef {
  readonly id: PropellantId;
  readonly name: string;
  readonly densityKgM3: number; // rho_w (kg/m^3)
  readonly nozzleCdMod: number; // viscous / two-phase discharge multiplier
  readonly chemPressureBar: number; // deterministic chemical pressure bonus (bar)
  readonly foamProtectRatio: number; // visual / low-q foam indicator
  readonly unlockPrice: number; // 0 = free once unlocked
  readonly unlockHwmM: number; // HWM threshold to unlock
  readonly description: string;
}

// === v1.5 Dynamic Weather Subsystem ===
export type WeatherKind = 'standard_calm' | 'clear_hot' | 'cloudy_shear' | 'drizzle';

export interface ThermalColumnDef {
  readonly xCenterM: number;
  readonly sigmaM: number; // Gaussian half-width [15, 24] m
  readonly strengthMs: number; // core updraft [2.5, 4.2] m/s
  readonly yCapM: number; // inversion lid [75, 105] m
  readonly phaseRad: number; // slow pulsation phase
  readonly freqRadS: number; // slow pulsation angular frequency
}

export interface WeatherProfile {
  readonly windowIndex: number;
  readonly kind: WeatherKind;
  readonly label: string;
  readonly windGroundMs: number;
  readonly windUpperMs: number;
  readonly shearRefHeightM: number; // default 40 m
  readonly shearExponent: number; // default 0.45
  readonly gustAmpMs: number;
  readonly gustOmega1: number;
  readonly gustPhi1: number;
  readonly gustPhi2: number;
  readonly tempC: number; // [0, 38], standard 15
  readonly pAmbHpa: number; // [985, 1030], standard 1013.25
  readonly pAmbPa: number; // pAmbHpa * 100, standard 101325
  readonly rhoAir: number; // ideal gas density (kg/m^3), standard 1.225
  readonly pSafeDeltaBar: number; // thermal pressure shift (<= 0 when hot)
  readonly pSafeMult: number; // multiplicative safe pressure factor (1.08 in drizzle, 1.0 otherwise)
  readonly padWetnessInit: number; // initial pad wetness [0, 0.55]
  readonly rainRatePerSec: number; // airborne rain wetting rate [0, 0.065] s^-1
  readonly thermals: readonly ThermalColumnDef[];
}

export interface AirFieldSample {
  wx: number;
  wy: number;
  inThermal: boolean;
  thermalUpdraftMs: number;
}

// === v1.5 DIY Config & Modifier Pipeline ===
export interface DiyConfig {
  ballastMassKg: number; // [0, 0.05] default 0
  ballastS: number; // [0.15, 0.95] default 0.90
  finScale: number; // 0.75 | 1.0 | 1.25 (or [0.65, 1.30]) default 1.0
  wingIncDeg: number; // [0, 4] default 0
  trimDeg: number; // [-1.5, +1.5] default 0
  nozzleBoreMm: number | null; // null = current nozzle default diameterMm
  tapeWraps: 0 | 1 | 2; // structural tape reinforcement wraps
  waterproofTape: boolean; // waterproof edge seal for paper/balsa parts
  propellantId: PropellantId; // default 'prop_water'
  launchRailLengthM: number; // 0.15 | 0.70 (or [0.15, 0.80]) default 0.15
}

export interface BakedRocketSpec {
  readonly loadout: Readonly<Loadout>;
  readonly resolved: ResolvedLoadout;
  readonly diy: Readonly<DiyConfig>;
  readonly propellant: PropellantDef;

  // Mass & geometry
  readonly bottleMassKg: number;
  readonly noseMassKg: number;
  readonly finsMassKg: number;
  readonly nozzleMassKg: number;
  readonly avionicsMassKg: number;
  readonly ballastMassKg: number;
  readonly ballastS: number;
  readonly tapeMassKg: number;
  readonly tapeS: number;
  readonly baseDryMassKg: number;

  readonly volumeM3: number;
  readonly lengthM: number;
  readonly diameterM: number;
  readonly areaRef: number;
  readonly waterRange: readonly [number, number];
  readonly anchors: BottleAnchors;

  // Wetting sensitivity (0 = immune, 0.25 = balsa, 1.0 = paper)
  readonly noseWettableFactor: number;
  readonly finWettableFactor: number;
  readonly hasWettablePart: boolean;
  readonly waterproofFactor: number; // 1.0 normal, 0.15 waterproofTape

  // Propulsion & nozzle
  readonly nozzleDiameterMm: number;
  readonly nozzleAreaM2: number;
  readonly nozzleLeakLoss: number;
  readonly nozzleThrustBoost: number;
  readonly nozzleCdEff: number;
  readonly propellantDensityKgM3: number;
  readonly chemPressureBar: number;
  readonly airTailTauSec: number;
  readonly airTailDurationSec: number;

  // Pressure & structural limits
  readonly pSafeEffBar: number;
  readonly pBurstEffBar: number;
  readonly canSplit: boolean;
  readonly splitProbMult: number;
  readonly qBreakBasePa: number;

  // Aerodynamics
  readonly cdBase: number;
  readonly copShift: number;
  readonly areaFinBase: number;
  readonly areaWingBase: number;
  readonly arEffBase: number;
  readonly wingIncRad: number;
  readonly trimRad: number;
  readonly launchRailLengthM: number;

  // Avionics
  readonly hasPitchControl: boolean;
  readonly hasStage2: boolean;
  readonly ctrlTorqueBase: number;
  readonly ctrlTorqueQ: number;
  readonly gyroDamping: number;
  readonly activeTrimDragFactor: number;
  readonly glideArBonus: number;
  readonly stage2AreaWing: number;
  readonly stage2AreaCap: number;
  readonly stage2ArEff: number;
  readonly stage2ArEffPerfect: number;
  readonly noseFragile: boolean;
}

export interface MassAeroScratch {
  dryMass: number;
  waterMass: number;
  totalMass: number;
  areaRef: number;
  sCoM: number;
  sCoP: number;
  sm: number;
  momentOfInertia: number;
  activeAreaFin: number;
  activeAreaWing: number;
  profileAreaWing: number;
  activeArEff: number;
  qBreakEff: number;
  cdWetMult: number;
}

// === v1.5 Research Discoveries, Telemetry Digest & Notebook ===
export type DiscoveryCategory = 'failure' | 'diy' | 'weather' | 'aerodynamics' | 'fun';
export type DiscoveryTier = 'T1' | 'T2' | 'T3' | 'weather' | 'fun';

export interface DiscoveryDef {
  readonly id: string;
  readonly title: string;
  readonly tier: DiscoveryTier;
  readonly unlockHwmM: number;
  readonly reward: number;
  readonly category: DiscoveryCategory;
  readonly hint: string;
}

export interface FlightTelemetryDigest {
  readonly deltaBestM: number;
  readonly xFinal: number;
  readonly peakAltitude: number;
  readonly peakSpeed: number;
  readonly peakQ: number;
  readonly flightTime: number;
  readonly totalRollDeg: number;
  readonly maxWetness: number;
  readonly thermalGainM: number;
  readonly coastingGainM: number;
  readonly isValidFlight: boolean;
  readonly titleId: string;
  readonly title: string;
  readonly diagnosis: string;
  readonly isFailure: boolean;
  readonly triggeredDiscoveryIds: readonly string[];
  readonly experimentSignature: string;
}

export interface PinnedExperiment {
  readonly id: string;
  readonly label: string;
  readonly loadout: Readonly<Loadout>;
  readonly diy: Readonly<DiyConfig>;
  readonly launchParams: Readonly<LaunchParams>;
  readonly weatherKind: WeatherKind;
  readonly xFinal: number;
  readonly peakQ?: number;
  readonly finBroken?: boolean;
  readonly trail: readonly TrajectoryPoint[];
}

export interface DiyUnlockState {
  readonly ballast: boolean; // HWM >= 0
  readonly tape: boolean; // HWM >= 0
  readonly waterproof: boolean; // HWM >= 0
  readonly nozzleBore: boolean; // HWM >= 25
  readonly propellant: boolean; // HWM >= 25
  readonly finTrim: boolean; // HWM >= 60 (finScale + wingIncDeg + trimDeg)
  readonly launchRail: boolean; // HWM >= 60
}

export type WaterBucket = 'low' | 'mid' | 'high';

export interface PinComparisonResult {
  readonly sameShopLoadout: boolean;
  readonly changedVars: readonly string[];
  readonly deltaDistanceM: number;
  readonly deltaPeakQPa: number;
  readonly summaryText: string;
}

export interface NotebookEntry {
  readonly id: string;
  readonly launchNo: number;
  readonly signature: string;
  readonly weatherKind: WeatherKind;
  readonly propellantId: PropellantId;
  readonly xFinal: number;
  readonly peakAltitude: number;
  readonly peakQ: number;
  readonly title: string;
  readonly isFailure: boolean;
}

export interface SaveDataV2 {
  schemaVersion: 2;
  money: number;
  bestDistance: number;
  unlockedIds: string[];
  equipped: Loadout;
  reachedMilestones: string[];
  launchCount: number;
  validFlightCount: number;
  windIntroduced: boolean;
  currentWindSpeed: number;
  lastLaunchParams: LaunchParams;
  ghostTrail: TrajectoryPoint[];
  diyConfig: DiyConfig;
  claimedDiscoveries: string[];
  weatherSeed: number;
  weatherWindowIndex: number;
  weatherValidFlightsInWindow: number;
  pinnedExperiment: PinnedExperiment | null;
  waterBuckets: WaterBucket[];
  recentNotebook: NotebookEntry[];
}

export interface LoadoutEvaluation {
  readonly dryMass: number;
  readonly waterMass: number;
  readonly totalMass: number;
  readonly areaRef: number;
  readonly lengthM: number;
  readonly sCoM: number;
  readonly sCoP: number;
  readonly sm: number;
  readonly stability: StabilityLevel;
  readonly sCoMDry: number;
  readonly sCoPDry: number;
  readonly smDry: number;
  readonly momentOfInertia: number;
  readonly pSafeBar: number;
  readonly pBurstBar: number;
  readonly hasPitchControl: boolean;
  readonly hasStage2: boolean;
}

export interface TrajectoryPoint {
  readonly x: number;
  readonly y: number;
  readonly theta: number;
  readonly t: number;
}

export interface MilestoneDef {
  readonly id: string;
  readonly distance: number;
  readonly name: string;
  readonly reward: number;
  readonly visualKind: 'sandbox' | 'wall' | 'shop' | 'lake' | 'bridge' | 'tower';
}

export interface RewardBreakdown {
  readonly distanceReward: number;
  readonly recordReward: number;
  readonly milestoneReward: number;
  readonly failureSubsidy: number;
  readonly discoveryReward?: number;
  readonly newDiscoveries?: readonly DiscoveryDef[];
  readonly total: number;
}

export interface RunResult {
  readonly xFinal: number;
  readonly peakAltitude: number;
  readonly peakSpeed: number;
  readonly peakQ: number;
  readonly flightTime: number;
  readonly totalRollDeg: number;
  readonly titleId: string;
  readonly title: string;
  readonly diagnosis: string;
  readonly isFailure: boolean;
  readonly isNewRecord: boolean;
  readonly prevBestDistance: number;
  readonly newMilestones: readonly MilestoneDef[];
  readonly rewardBreakdown: RewardBreakdown;
  readonly events: readonly GameEvent[];
  readonly digest?: FlightTelemetryDigest;
  readonly pinComparison?: PinComparisonResult | null;
}

export interface EconomyState {
  readonly money: number;
  readonly bestDistance: number;
  readonly unlockedIds: readonly string[];
  readonly equipped: Readonly<Loadout>;
  readonly reachedMilestones: readonly string[];
  readonly launchCount: number;
  readonly validFlightCount: number;
  readonly windIntroduced: boolean;
  readonly lastResult: RunResult | null;
  readonly claimedDiscoveries?: readonly string[];
  readonly weatherWindowIndex?: number;
  readonly weatherWindowRemaining?: number;
}

export interface FlightInput {
  pitchInput: -1 | 0 | 1;
  deployStage2: boolean;
}

export interface SimSnapshot {
  readonly phase: SimPhase;
  readonly flightStage: FlightStage;
  readonly loadout: Readonly<Loadout>;
  readonly resolvedLoadout: ResolvedLoadout;
  readonly evaluation: LoadoutEvaluation;
  readonly launchParams: Readonly<LaunchParams>;
  readonly currentPressureBar: number;
  readonly isQuickPumping: boolean;
  readonly pumpProgress: number;

  // Physics telemetry
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly speed: number;
  readonly theta: number; // rad, 0 = +x, pi/2 = +y
  readonly omega: number; // rad/s
  readonly alpha: number; // angle of attack (rad)
  readonly q: number; // dynamic pressure (Pa)
  readonly qLat: number; // lateral dynamic pressure (Pa)
  readonly waterMass: number;
  readonly waterRatio: number; // remaining water / bottle volume (0..0.8)
  readonly pressurePa: number; // internal absolute pressure (Pa)
  readonly sCoM: number;
  readonly sCoP: number;
  readonly sm: number;
  readonly stability: StabilityLevel;
  readonly windSpeed: number;
  readonly windNoticePending: boolean;

  // Dynamic status flags
  readonly finBroken: boolean;
  readonly isSplit: boolean;
  readonly stageDeployed: boolean;
  readonly stageDeployPerfect: boolean;
  readonly canDeployStage2: boolean;
  readonly stalling: boolean;
  readonly noseCrumpled: boolean;
  readonly burstOccurred: boolean;
  readonly buried: boolean;
  readonly onGround: boolean;
  readonly bounceCount: number;
  readonly totalRollDeg: number;
  readonly peakAltitude: number;
  readonly peakSpeed: number;
  readonly peakQ: number;
  readonly maxDistance: number;
  readonly pitchInput: -1 | 0 | 1;
  readonly lowAirspeedControl: boolean;
  readonly airTailDone: boolean;
  readonly groundTime: number;

  // Visual / QA context
  readonly ghostTrail: readonly TrajectoryPoint[];
  readonly currentTrail: readonly TrajectoryPoint[];
  readonly events: readonly GameEvent[];
  readonly frameEvents: readonly GameEvent[];
  readonly fps: number;
  readonly nanDetected: boolean;
  readonly economy: EconomyState;
  readonly lastResult: RunResult | null;
  readonly hoverPreviewPart: AnyPart | null;
  readonly hoverEvaluation: LoadoutEvaluation | null;
  readonly activeSlot: PartSlot;

  // v1.5 optional incremental fields (100% M1 backward compatible)
  readonly diy?: Readonly<DiyConfig>;
  readonly diyUnlocks?: DiyUnlockState;
  readonly weather?: Readonly<WeatherProfile>;
  readonly nextWeatherHint?: WeatherKind;
  readonly wetness?: number;
  readonly localWindX?: number;
  readonly localWindY?: number;
  readonly inThermal?: boolean;
  readonly effectivePressureBar?: number;
  readonly pinnedExperiment?: PinnedExperiment | null;
  readonly canPinLastFlight?: boolean;
  readonly waterBuckets?: readonly WaterBucket[];
  readonly recentNotebook?: readonly NotebookEntry[];
}

export interface GameActions {
  selectSlot(slot: PartSlot): void;
  equipPart(partId: string): boolean;
  buyPart(partId: string): boolean;
  setHoverPart(partId: string | null): void;
  goToLaunchpad(): void;
  goToWorkshop(): void;
  setAngle(angleDeg: number): void;
  setFillRatio(fillRatio: number): void;
  setTargetPressure(pressureBar: number): void;
  pumpOnce(): void;
  startLaunch(skipQuickPump?: boolean): void;
  triggerSpace(): void;
  setPitchInput(input: -1 | 0 | 1): void;
  skipLanding(): void;
  retry(): void;
  dismissWindNotice(): void;
  resetSave(): void;
  // v1.5 optional incremental actions
  refundPart?(partId: string): boolean;
  setDiyConfig?(patch: Partial<DiyConfig>): void;
  pinLastFlight?(): void;
  clearPinnedFlight?(): void;
}

export interface QAOverrides {
  seed?: number;
  windSpeed?: number | null; // null clears override
  burstRoll?: number | null; // [0, 1), deterministic override for burst check
  splitRoll?: number | null; // [0, 1), deterministic override for bottle_split check
  splitTimeRoll?: number | null; // [0, 1), deterministic override for split trigger time in [0.02, 0.14]s
  timeScale?: number; // visual/sim speed multiplier for QA
  weatherPreset?: WeatherKind | null;
  weather?: Partial<WeatherProfile> | null;
  weatherOverride?: Partial<WeatherProfile> | null;
  diy?: Partial<DiyConfig> | null;
}

export interface HeadlessControlScript {
  /** Return pitch input (-1, 0, +1) and whether to press Space for stage 2 at current state */
  (state: {
    t: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    theta: number;
    omega: number;
    alpha: number;
    q: number;
    airTailDone: boolean;
    canDeployStage2: boolean;
    stageDeployed: boolean;
    finBroken: boolean;
    onGround: boolean;
  }): FlightInput;
}

export interface HeadlessRunOptions {
  windSpeed?: number;
  seed?: number;
  burstRoll?: number;
  splitRoll?: number;
  splitTimeRoll?: number;
  maxSimTime?: number;
  prevBestDistance?: number;
  reachedMilestones?: readonly string[];
  controlScript?: HeadlessControlScript;
  recordTrail?: boolean;
  // v1.5 incremental options
  diy?: Partial<DiyConfig>;
  weather?: WeatherProfile | Partial<WeatherProfile>;
  weatherPreset?: WeatherKind;
}

export interface HeadlessRunResult {
  readonly xFinal: number;
  readonly peakAltitude: number;
  readonly peakSpeed: number;
  readonly peakQ: number;
  readonly flightTime: number;
  readonly totalRollDeg: number;
  readonly smInitial: number;
  readonly smDry: number;
  readonly finBroken: boolean;
  readonly isSplit: boolean;
  readonly burstOccurred: boolean;
  readonly stageDeployed: boolean;
  readonly stageDeployPerfect: boolean;
  readonly noseCrumpled: boolean;
  readonly bounceCount: number;
  readonly groundTime: number;
  readonly minX: number;
  readonly minY: number;
  readonly nanDetected: boolean;
  readonly settled: boolean;
  readonly events: readonly GameEvent[];
  readonly result: RunResult;
  readonly trail: readonly TrajectoryPoint[];
  // v1.5 telemetry
  readonly maxWetness?: number;
  readonly thermalGainM?: number;
  readonly coastingGainM?: number;
  readonly pSafeEffBar?: number;
  readonly weatherKind?: WeatherKind;
  readonly maxEarlyAlphaDeg?: number;
  readonly digest?: FlightTelemetryDigest;
}

export interface BottleRocketQA {
  getSnapshot(): SimSnapshot;
  getEconomy(): EconomyState;
  setOverrides(overrides: QAOverrides): void;
  runHeadless(
    loadout: Loadout,
    launchParams: LaunchParams,
    options?: HeadlessRunOptions
  ): HeadlessRunResult;
}

declare global {
  interface Window {
    __BOTTLE_ROCKET_QA__?: BottleRocketQA;
  }
}
