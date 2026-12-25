/**
 * Physical and simulation constants — GDD v1.0 §3.1 & §3.2 & §3.3
 */
export const PHYSICS_CONSTANTS = {
  /** Fixed physics substep (s) */
  FIXED_DT: 1 / 120,
  /** Max physics substeps per render frame */
  MAX_SUB_STEPS: 8,

  /** Gravity acceleration (m/s^2) */
  G: 9.81,
  /** Water density (kg/m^3) */
  RHO_WATER: 1000,
  /** Air density (kg/m^3) */
  RHO_AIR: 1.225,
  /** Standard atmospheric pressure (Pa) */
  P_ATM: 101325,
  /** Bar to Pa conversion */
  BAR_TO_PA: 100000,
  /** Polytropic expansion exponent for air inside bottle */
  GAMMA: 1.25,
  /** Nozzle discharge velocity factor */
  C_NOZZLE: 0.93,
  /** Normal crossflow drag coefficient (tuned for broadside tumbling drag) */
  C_D_ALPHA: 4.8,
  /** Lift curve slope */
  C_L_SLOPE: 3.2,
  /** Static stability restoring/destabilizing torque coefficient */
  K_STAB: 3.2,
  /** Base angular velocity damping (1/s) */
  K_DAMP: 0.08,
  /** Speed-proportional angular damping coefficient */
  K_DAMP_V: 0.015,
  /** Minimum moment of inertia floor (kg*m^2) */
  I_MIN: 0.0015,
  /** Base structural moment of inertia (kg*m^2) */
  I_BASE: 0.0008,
  /** Angular velocity clamp (rad/s) */
  OMEGA_MAX: 40,
  /** Minimum total axial drag coefficient floor */
  CD_MIN: 0.14,
  /** Backstop hay bale X minimum (m) */
  X_MIN: -15.0,

  /** Normalized axial stations */
  S_BODY_COP_BASE: 0.56,
  S_FIN: 0.08,
  S_WING: 0.38,
  S_AVIONICS: 0.62,
  S_BOTTLE_COM: 0.45,

  /** Aerodynamic CoP weighting */
  W_BODY_MULT: 1.0,
  W_FIN_MULT: 5.0,
  W_WING_MULT: 1.4,

  /** Stability margin thresholds */
  SM_GREEN_MIN: 0.05,
  SM_RED_MAX: -0.03,

  /** Air tail thrust phase */
  AIR_TAIL_DURATION: 0.06,
  AIR_TAIL_TAU: 0.03,
  AIR_TAIL_COEFF: 0.62,

  /** Wing airfoil profile drag coefficient */
  C_D_WING: 0.0165,

  /** Stall envelope */
  STALL_START_DEG: 18,
  STALL_FULL_DEG: 32,
  STALL_MIN_FACTOR: 0.22,

  /** Fin snap residual ratio and yaw impulse */
  FIN_SNAP_RESIDUAL_RATIO: 0.2,
  FIN_SNAP_OMEGA_IMPULSE: 6.0,

  /** Stage 2 glide deployment rules */
  STAGE2_MIN_TIME: 0.6,
  STAGE2_PERFECT_VY_MAX: 5.0,

  /** Landing & bounce safeguards */
  BURY_IMPACT_ANGLE_DEG: 35,
  BURY_NOSE_DOWN_MIN: 0.55,
  BURY_SPEED_MIN: 12.0,
  MAX_BOUNCES: 2,
  BOUNCE_VY_RESTITUTION: 0.35,
  BOUNCE_VX_RETENTION: 0.78,
  BOUNCE_VY_MIN: 0.8,
  GROUND_FRICTION_G: 0.85,
  SETTLE_VX_THRESHOLD: 0.3,
  SETTLE_HOLD_TIME: 0.4,
  SETTLE_MAX_GROUND_TIME: 3.0,

  /** Launch parameter bounds */
  MIN_ANGLE_DEG: 15,
  MAX_ANGLE_DEG: 85,
  MIN_FILL_RATIO: 0,
  MAX_FILL_RATIO: 0.8,
  MIN_PRESSURE_BAR: 1.0,

  /** Wind & quick-pump timing */
  FREE_CALM_FLIGHTS: 3,
  WIND_REROLL_INTERVAL: 3,
  WIND_MIN: -3.0,
  WIND_MAX: 3.0,
  QUICK_PUMP_DURATION: 0.35,
  LOW_AIRSPEED_Q_THRESHOLD: 40,

  /** Economy parameters */
  INITIAL_MONEY: 10,
  DISTANCE_REWARD_RATE: 0.45,
  RECORD_REWARD_RATE: 0.6,

  /** Hard safety ceiling for simulation time (s) */
  HARD_MAX_FLIGHT_TIME: 39.5,
} as const;
