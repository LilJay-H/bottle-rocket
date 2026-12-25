export type PartSlot = 'bottle' | 'nose' | 'fins' | 'nozzle' | 'avionics';

export interface PartBase {
  readonly id: string;
  readonly slot: PartSlot;
  readonly name: string;
  readonly price: number;
  readonly mass: number; // kg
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
    };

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
}

export interface QAOverrides {
  seed?: number;
  windSpeed?: number | null; // null clears override
  burstRoll?: number | null; // [0, 1), deterministic override for burst check
  splitRoll?: number | null; // [0, 1), deterministic override for bottle_split check
  splitTimeRoll?: number | null; // [0, 1), deterministic override for split trigger time in [0.02, 0.14]s
  timeScale?: number; // visual/sim speed multiplier for QA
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
