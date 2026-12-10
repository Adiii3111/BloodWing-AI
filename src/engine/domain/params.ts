// Model parameters and the assumption registry.
//
// Every number the engines use lives in ModelParams. PARAM_DEFS documents each scalar:
// units, bounds, classification and source. No parameter is classified "validated":
// none has been validated against operational data. Sources marked "reference to be
// confirmed" name the kind of document that should be cited after literature review;
// they are not citations.

import type { BloodGroup, MatchedProfile, PatientCategory } from './types';

export type ParamClass = 'literature' | 'user' | 'synthetic' | 'preliminary' | 'validated';

export const PARAM_CLASS_LABEL: Record<ParamClass, string> = {
  literature: 'Literature-derived',
  user: 'User-defined',
  synthetic: 'Synthetic',
  preliminary: 'Preliminary assumption',
  validated: 'Validated input',
};

export interface ModelParams {
  sim: {
    horizonDays: number;
    warmupDays: number;
    planningIntervalMin: number;
    lookaheadMin: number;
    /** 1 = idle vehicles may take upcoming routes early (arrival still within the early-arrival limit). */
    workAhead: number;
  };
  demand: {
    categories: PatientCategory[];
    demandScale: number;
    clinicStartHour: number;
    clinicEndHour: number;
    /** 0 = appointments spread evenly over clinic hours; 1 = strongly concentrated in the morning. */
    concentration: number;
    clinicDaysPerWeek: number;
    confirmLeadHours: number;
    cancelProb: number;
    lateCancelShare: number;
    rescheduleProb: number;
    quantityChangeProb: number;
  };
  bloodGroupMix: Record<BloodGroup, number>;
  profiles: {
    /** Among patients who need matching, the share requiring each profile. */
    patientMix: Record<MatchedProfile, number>;
    /** Share of produced units that carry each profile tag (the rest are 'STD'). */
    supplyShare: Record<MatchedProfile, number>;
  };
  compatibility: { rule: 'identical' | 'compatible' };
  supply: {
    dailyUnitsMean: number;
    backgroundDailyUnitsMean: number;
    shelfLifeDays: number;
    ageAtReceiptMinDays: number;
    ageAtReceiptMaxDays: number;
    initialStockDays: number;
    /** Units must remain in date this long after the appointment. */
    minRemainingAfterApptHours: number;
  };
  center: {
    prepMin: number;
    loadingMin: number;
    returnAcceptProb: number;
  };
  hospital: {
    prepMin: number;
    receivingMin: number;
    receivingDelayProb: number;
    receivingDelayMeanMin: number;
    maxPatientWaitMin: number;
  };
  jit: {
    safetyBufferMin: number;
    maxEarlyArrivalMin: number;
    planningTravelFactor: number;
  };
  replenishment: {
    reviewHour: number;
    windowStartMin: number;
    windowEndMin: number;
    coverDays: number;
    serviceLevel: number;
  };
  drone: {
    fleetSize: number;
    payloadKg: number;
    packagingKg: number;
    unitWeightKg: number;
    cruiseKmh: number;
    batteryWh: number;
    whPerKmEmpty: number;
    whPerKmPerKg: number;
    takeoffLandingWh: number;
    takeoffLandingMin: number;
    reservePct: number;
    chargeKw: number;
    turnaroundMin: number;
    unloadMin: number;
    coldChainMin: number;
    failureProb: number;
    repairHours: number;
    travelNoiseSigma: number;
    opStartHour: number;
    opEndHour: number;
    operatorRatio: number;
  };
  ground: {
    fleetSize: number;
    contingencyFleet: number;
    capacityUnits: number;
    freeFlowKmh: number;
    circuity: number;
    peakFactor: number;
    trafficScale: number;
    fuelLPer100km: number;
    unloadMin: number;
    coldChainMin: number;
    travelNoiseSigma: number;
    incidentProb: number;
    incidentDelayMeanMin: number;
  };
  weather: {
    severeEpisodeProbPerDay: number;
    severeMinHours: number;
    severeMaxHours: number;
    marginalDayProb: number;
    marginalSpeedFactor: number;
    marginalEnergyFactor: number;
  };
  economics: {
    droneCapexUsd: number;
    droneLifeYears: number;
    droneMaintUsdPerFlightHour: number;
    chargerCapexUsd: number;
    chargerLifeYears: number;
    electricityUsdPerKWh: number;
    operatorWageUsdPerHour: number;
    vanCapexUsd: number;
    vanLifeYears: number;
    vanMaintUsdPerKm: number;
    fuelUsdPerL: number;
    driverWageUsdPerHour: number;
    driverPaidOverheadMin: number;
    packagingUsdPerShipment: number;
    holdingUsdPerUnitDayCenter: number;
    holdingUsdPerUnitDayHospital: number;
    rbcUnitCostUsd: number;
  };
  emissions: {
    dieselKgCO2ePerL: number;
    gridKgCO2ePerKWh: number;
    chargingEfficiency: number;
  };
}

export const DEFAULT_CATEGORIES: PatientCategory[] = [
  {
    id: 'tdt',
    name: 'Transfusion-dependent β-thalassemia',
    share: 0.45,
    intervalDaysMin: 21,
    intervalDaysMax: 28,
    unitsMin: 2,
    unitsMax: 3,
    matchedProb: 0.6,
    maxUnitAgeDays: 21,
  },
  {
    id: 'scd',
    name: 'Sickle cell disease (chronic transfusion programme)',
    share: 0.35,
    intervalDaysMin: 28,
    intervalDaysMax: 35,
    unitsMin: 2,
    unitsMax: 4,
    matchedProb: 0.9,
    maxUnitAgeDays: 21,
  },
  {
    id: 'other',
    name: 'Other chronic transfusion requirement',
    share: 0.2,
    intervalDaysMin: 14,
    intervalDaysMax: 28,
    unitsMin: 1,
    unitsMax: 2,
    matchedProb: 0.15,
    maxUnitAgeDays: 42,
  },
];

export function defaultParams(): ModelParams {
  return {
    sim: { horizonDays: 35, warmupDays: 7, planningIntervalMin: 30, lookaheadMin: 180, workAhead: 1 },
    demand: {
      categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      demandScale: 1,
      clinicStartHour: 8,
      clinicEndHour: 16,
      concentration: 0.4,
      clinicDaysPerWeek: 5,
      confirmLeadHours: 48,
      cancelProb: 0.06,
      lateCancelShare: 0.3,
      rescheduleProb: 0.05,
      quantityChangeProb: 0.05,
    },
    bloodGroupMix: { 'O+': 0.37, 'O-': 0.07, 'A+': 0.36, 'A-': 0.06, 'B+': 0.09, 'B-': 0.02, 'AB+': 0.03, 'AB-': 0.01 },
    profiles: { patientMix: { P1: 0.55, P2: 0.3, P3: 0.15 }, supplyShare: { P1: 0.22, P2: 0.1, P3: 0.04 } },
    compatibility: { rule: 'identical' },
    supply: {
      dailyUnitsMean: 64,
      backgroundDailyUnitsMean: 38,
      shelfLifeDays: 42,
      ageAtReceiptMinDays: 1,
      ageAtReceiptMaxDays: 4,
      initialStockDays: 6,
      minRemainingAfterApptHours: 24,
    },
    center: { prepMin: 20, loadingMin: 5, returnAcceptProb: 0.85 },
    hospital: { prepMin: 60, receivingMin: 15, receivingDelayProb: 0.05, receivingDelayMeanMin: 30, maxPatientWaitMin: 240 },
    jit: { safetyBufferMin: 45, maxEarlyArrivalMin: 240, planningTravelFactor: 1.25 },
    replenishment: { reviewHour: 6, windowStartMin: 60, windowEndMin: 360, coverDays: 4, serviceLevel: 0.95 },
    drone: {
      fleetSize: 4,
      payloadKg: 2.5,
      packagingKg: 0.6,
      unitWeightKg: 0.35,
      cruiseKmh: 72,
      batteryWh: 1200,
      whPerKmEmpty: 20,
      whPerKmPerKg: 5,
      takeoffLandingWh: 15,
      takeoffLandingMin: 1.5,
      reservePct: 20,
      chargeKw: 1.5,
      turnaroundMin: 8,
      unloadMin: 4,
      coldChainMin: 240,
      failureProb: 0.01,
      repairHours: 24,
      travelNoiseSigma: 0.06,
      opStartHour: 5,
      opEndHour: 22,
      operatorRatio: 4,
    },
    ground: {
      fleetSize: 2,
      contingencyFleet: 1,
      capacityUnits: 80,
      freeFlowKmh: 32,
      circuity: 1.35,
      peakFactor: 0.62,
      trafficScale: 1,
      fuelLPer100km: 13,
      unloadMin: 8,
      coldChainMin: 480,
      travelNoiseSigma: 0.18,
      incidentProb: 0.03,
      incidentDelayMeanMin: 25,
    },
    weather: {
      severeEpisodeProbPerDay: 0.12,
      severeMinHours: 2,
      severeMaxHours: 8,
      marginalDayProb: 0.25,
      marginalSpeedFactor: 0.85,
      marginalEnergyFactor: 1.15,
    },
    economics: {
      droneCapexUsd: 45000,
      droneLifeYears: 3,
      droneMaintUsdPerFlightHour: 20,
      chargerCapexUsd: 6000,
      chargerLifeYears: 8,
      electricityUsdPerKWh: 0.28,
      operatorWageUsdPerHour: 48,
      vanCapexUsd: 60000,
      vanLifeYears: 8,
      vanMaintUsdPerKm: 0.25,
      fuelUsdPerL: 1.05,
      driverWageUsdPerHour: 32,
      driverPaidOverheadMin: 15,
      packagingUsdPerShipment: 18,
      holdingUsdPerUnitDayCenter: 1.5,
      holdingUsdPerUnitDayHospital: 2.5,
      rbcUnitCostUsd: 215,
    },
    emissions: { dieselKgCO2ePerL: 2.68, gridKgCO2ePerKWh: 0.25, chargingEfficiency: 0.9 },
  };
}

export interface ParamDef {
  key: string;
  label: string;
  group: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  cls: ParamClass;
  source: string;
  description?: string;
}

const PRELIM = 'Preliminary modelling assumption; requires literature review or faculty input.';
const SYN = 'Synthetic value chosen to generate plausible test data; not an empirical estimate.';
const USER = 'Experimental design choice set by the researcher.';

const d = (
  key: string,
  label: string,
  group: string,
  unit: string,
  min: number,
  max: number,
  step: number,
  cls: ParamClass,
  source: string,
  description?: string,
): ParamDef => ({ key, label, group, unit, min, max, step, cls, source, description });

export const PARAM_DEFS: ParamDef[] = [
  d('sim.horizonDays', 'Simulation horizon', 'Simulation', 'days', 7, 120, 1, 'user', USER),
  d('sim.warmupDays', 'Warm-up period', 'Simulation', 'days', 0, 30, 1, 'user', USER, 'Statistics are collected only after the warm-up, once inventories reach a steady pattern.'),
  d('sim.planningIntervalMin', 'Planning epoch', 'Simulation', 'min', 10, 120, 5, 'user', USER, 'How often the dispatch optimizer re-plans (rolling horizon).'),
  d('sim.lookaheadMin', 'Consolidation look-ahead', 'Simulation', 'min', 30, 480, 15, 'preliminary', PRELIM, 'Deliveries whose latest dispatch falls within this window are considered together, enabling consolidation.'),

  d('sim.workAhead', 'Work ahead when idle', 'Simulation', '0/1', 0, 1, 1, 'user', USER, 'When 1, an idle vehicle may start an upcoming route early, provided every arrival stays within the maximum early-arrival window.'),

  d('demand.demandScale', 'Patient demand scale', 'Demand', '×', 0.25, 4, 0.05, 'user', USER, 'Multiplies every hospital’s synthetic patient count.'),
  d('demand.clinicStartHour', 'Clinic opening hour', 'Demand', 'h', 5, 12, 0.5, 'synthetic', SYN),
  d('demand.clinicEndHour', 'Last appointment hour', 'Demand', 'h', 12, 22, 0.5, 'synthetic', SYN),
  d('demand.concentration', 'Appointment concentration', 'Demand', '0–1', 0, 1, 0.05, 'synthetic', SYN, '0 spreads appointments evenly across clinic hours; 1 concentrates them in the early morning.'),
  d('demand.clinicDaysPerWeek', 'Clinic days per week', 'Demand', 'days', 3, 7, 1, 'synthetic', SYN),
  d('demand.confirmLeadHours', 'Confirmation lead time', 'Demand', 'h', 6, 168, 1, 'preliminary', PRELIM, 'How far ahead of the appointment the regional center is asked to reserve units.'),
  d('demand.cancelProb', 'Cancellation probability', 'Demand', 'prob.', 0, 0.5, 0.01, 'synthetic', SYN),
  d('demand.lateCancelShare', 'Share of late cancellations', 'Demand', 'prob.', 0, 1, 0.05, 'synthetic', SYN, 'Fraction of cancellations announced less than 12 h before the appointment.'),
  d('demand.rescheduleProb', 'Rescheduling probability', 'Demand', 'prob.', 0, 0.5, 0.01, 'synthetic', SYN),
  d('demand.quantityChangeProb', 'Quantity-change probability', 'Demand', 'prob.', 0, 0.5, 0.01, 'synthetic', SYN),

  d('bloodGroupMix.O+', 'Patients & donors O+', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('bloodGroupMix.O-', 'Patients & donors O−', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('bloodGroupMix.A+', 'Patients & donors A+', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('bloodGroupMix.A-', 'Patients & donors A−', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('bloodGroupMix.B+', 'Patients & donors B+', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('bloodGroupMix.B-', 'Patients & donors B−', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('bloodGroupMix.AB+', 'Patients & donors AB+', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('bloodGroupMix.AB-', 'Patients & donors AB−', 'Blood groups', 'share', 0, 1, 0.01, 'literature', 'Commonly published U.S. population ABO/RhD frequency; reference to be confirmed.'),
  d('profiles.supplyShare.P1', 'Units tagged profile P1', 'Antigen profiles', 'share', 0, 0.6, 0.01, 'synthetic', SYN, 'Abstract matched profile; not a real antigen system.'),
  d('profiles.supplyShare.P2', 'Units tagged profile P2', 'Antigen profiles', 'share', 0, 0.6, 0.01, 'synthetic', SYN),
  d('profiles.supplyShare.P3', 'Units tagged profile P3', 'Antigen profiles', 'share', 0, 0.6, 0.01, 'synthetic', SYN),

  d('supply.dailyUnitsMean', 'RBC units received per day', 'Supply', 'units/day', 5, 400, 1, 'synthetic', SYN),
  d('supply.backgroundDailyUnitsMean', 'Other-customer demand', 'Supply', 'units/day', 0, 300, 1, 'synthetic', SYN, 'Units the regional center issues to demand outside the study scope (other hospitals, emergency use).'),
  d('supply.shelfLifeDays', 'RBC shelf life', 'Supply', 'days', 21, 42, 1, 'literature', 'Maximum storage commonly stated for RBCs in additive solution; reference to be confirmed (e.g., AABB Standards, product labelling).'),
  d('supply.ageAtReceiptMinDays', 'Minimum age on receipt', 'Supply', 'days', 0, 10, 1, 'preliminary', PRELIM),
  d('supply.ageAtReceiptMaxDays', 'Maximum age on receipt', 'Supply', 'days', 0, 14, 1, 'preliminary', PRELIM),
  d('supply.initialStockDays', 'Initial center stock', 'Supply', 'days of supply', 0, 20, 1, 'synthetic', SYN),
  d('supply.minRemainingAfterApptHours', 'Minimum remaining shelf life', 'Supply', 'h', 0, 240, 12, 'preliminary', PRELIM, 'Units must stay in date at least this long after the appointment.'),

  d('center.prepMin', 'Center preparation time', 'Regional center', 'min', 0, 120, 5, 'preliminary', PRELIM, 'Pick, label, pack.'),
  d('center.loadingMin', 'Loading time', 'Regional center', 'min', 0, 30, 1, 'preliminary', PRELIM),
  d('center.returnAcceptProb', 'Return acceptance probability', 'Regional center', 'prob.', 0, 1, 0.05, 'preliminary', PRELIM, 'Probability a returned unit passes cold-chain review and re-enters stock.'),

  d('hospital.prepMin', 'Pre-transfusion preparation', 'Hospital', 'min', 15, 240, 5, 'preliminary', PRELIM, 'Receipt-to-issue laboratory and clinical steps (e.g., crossmatch, issue, bedside checks).'),
  d('hospital.receivingMin', 'Receiving and verification', 'Hospital', 'min', 0, 60, 5, 'preliminary', PRELIM),
  d('hospital.receivingDelayProb', 'Receiving-delay probability', 'Hospital', 'prob.', 0, 0.5, 0.01, 'synthetic', SYN),
  d('hospital.receivingDelayMeanMin', 'Mean receiving delay', 'Hospital', 'min', 0, 180, 5, 'synthetic', SYN),
  d('hospital.maxPatientWaitMin', 'Maximum patient wait', 'Hospital', 'min', 30, 720, 15, 'preliminary', PRELIM, 'Beyond this delivery-related delay the appointment is counted as unfulfilled.'),

  d('jit.safetyBufferMin', 'Operational safety buffer', 'JIT engine', 'min', 0, 240, 5, 'user', USER),
  d('jit.maxEarlyArrivalMin', 'Maximum early arrival', 'JIT engine', 'min', 30, 1440, 15, 'user', USER, 'Deliveries may arrive at most this long before the required receipt time.'),
  d('jit.planningTravelFactor', 'Planning travel-time factor', 'JIT engine', '×', 1, 2, 0.05, 'user', USER, 'Planned travel times are inflated by this factor to protect against variability.'),

  d('replenishment.reviewHour', 'Review hour', 'Replenishment', 'h', 0, 23, 1, 'preliminary', PRELIM),
  d('replenishment.windowStartMin', 'Delivery window opens', 'Replenishment', 'min after review', 0, 600, 15, 'preliminary', PRELIM),
  d('replenishment.windowEndMin', 'Delivery window closes', 'Replenishment', 'min after review', 60, 1440, 15, 'preliminary', PRELIM),
  d('replenishment.coverDays', 'Target days of cover', 'Replenishment', 'days', 1, 14, 0.5, 'preliminary', PRELIM),
  d('replenishment.serviceLevel', 'Base-stock service level', 'Replenishment', 'prob.', 0.5, 0.999, 0.005, 'preliminary', PRELIM),

  d('drone.fleetSize', 'Drone fleet size', 'Drone', 'drones', 0, 40, 1, 'user', USER),
  d('drone.payloadKg', 'Maximum payload', 'Drone', 'kg', 0.5, 10, 0.1, 'preliminary', PRELIM),
  d('drone.packagingKg', 'Packaging weight per mission', 'Drone', 'kg', 0, 3, 0.05, 'preliminary', PRELIM, 'Insulated shipper and coolant.'),
  d('drone.unitWeightKg', 'Weight per RBC unit', 'Drone', 'kg', 0.2, 0.6, 0.01, 'preliminary', PRELIM),
  d('drone.cruiseKmh', 'Cruise speed', 'Drone', 'km/h', 20, 150, 1, 'preliminary', PRELIM),
  d('drone.batteryWh', 'Battery capacity', 'Drone', 'Wh', 100, 5000, 50, 'preliminary', PRELIM),
  d('drone.whPerKmEmpty', 'Energy per km (empty)', 'Drone', 'Wh/km', 2, 100, 1, 'preliminary', PRELIM),
  d('drone.whPerKmPerKg', 'Energy per km per kg payload', 'Drone', 'Wh/(km·kg)', 0, 30, 0.5, 'preliminary', PRELIM),
  d('drone.takeoffLandingWh', 'Energy per take-off/landing', 'Drone', 'Wh', 0, 100, 1, 'preliminary', PRELIM),
  d('drone.takeoffLandingMin', 'Time per take-off/landing', 'Drone', 'min', 0, 10, 0.5, 'preliminary', PRELIM),
  d('drone.reservePct', 'Battery reserve', 'Drone', '%', 0, 50, 1, 'user', USER),
  d('drone.chargeKw', 'Charging power', 'Drone', 'kW', 0.1, 10, 0.1, 'preliminary', PRELIM),
  d('drone.turnaroundMin', 'Turnaround time', 'Drone', 'min', 0, 60, 1, 'preliminary', PRELIM),
  d('drone.unloadMin', 'Unloading time per stop', 'Drone', 'min', 0, 30, 1, 'preliminary', PRELIM),
  d('drone.coldChainMin', 'Shipper hold time', 'Drone', 'min', 30, 720, 15, 'preliminary', PRELIM, 'Maximum time from packing to the last delivery of a mission.'),
  d('drone.failureProb', 'Pre-flight failure probability', 'Drone', 'prob.', 0, 0.2, 0.005, 'synthetic', SYN),
  d('drone.repairHours', 'Repair time', 'Drone', 'h', 1, 168, 1, 'synthetic', SYN),
  d('drone.travelNoiseSigma', 'Flight-time variability', 'Drone', 'σ (log)', 0, 0.5, 0.01, 'synthetic', SYN),
  d('drone.opStartHour', 'Operating window start', 'Drone', 'h', 0, 23, 1, 'preliminary', PRELIM),
  d('drone.opEndHour', 'Operating window end', 'Drone', 'h', 1, 24, 1, 'preliminary', PRELIM),
  d('drone.operatorRatio', 'Drones per remote operator', 'Drone', 'drones', 1, 20, 1, 'preliminary', PRELIM),

  d('ground.fleetSize', 'Ground fleet size', 'Ground', 'vehicles', 0, 20, 1, 'user', USER),
  d('ground.contingencyFleet', 'Contingency vehicles (drone scenarios)', 'Ground', 'vehicles', 0, 10, 1, 'user', USER),
  d('ground.capacityUnits', 'Vehicle capacity', 'Ground', 'units', 10, 400, 5, 'preliminary', PRELIM),
  d('ground.freeFlowKmh', 'Free-flow urban speed', 'Ground', 'km/h', 10, 80, 1, 'preliminary', PRELIM),
  d('ground.circuity', 'Road circuity factor', 'Ground', '×', 1, 2, 0.01, 'preliminary', PRELIM, 'Road distance = circuity × great-circle distance.'),
  d('ground.peakFactor', 'Peak-hour speed factor', 'Ground', '×', 0.2, 1, 0.01, 'preliminary', PRELIM),
  d('ground.trafficScale', 'Traffic severity', 'Ground', '×', 0.5, 3, 0.05, 'user', USER, 'Scales peak-hour slow-down and travel-time variability.'),
  d('ground.fuelLPer100km', 'Fuel consumption', 'Ground', 'L/100 km', 4, 30, 0.5, 'preliminary', PRELIM),
  d('ground.unloadMin', 'Unloading time per stop', 'Ground', 'min', 0, 30, 1, 'preliminary', PRELIM),
  d('ground.coldChainMin', 'Shipper hold time', 'Ground', 'min', 60, 1440, 15, 'preliminary', PRELIM),
  d('ground.travelNoiseSigma', 'Travel-time variability', 'Ground', 'σ (log)', 0, 0.8, 0.01, 'synthetic', SYN),
  d('ground.incidentProb', 'Traffic-incident probability', 'Ground', 'prob./trip', 0, 0.3, 0.01, 'synthetic', SYN),
  d('ground.incidentDelayMeanMin', 'Mean incident delay', 'Ground', 'min', 0, 120, 5, 'synthetic', SYN),

  d('weather.severeEpisodeProbPerDay', 'Severe-weather episodes', 'Weather', 'prob./day', 0, 1, 0.01, 'synthetic', SYN, 'Drones are grounded during an episode.'),
  d('weather.severeMinHours', 'Episode length (min)', 'Weather', 'h', 0.5, 24, 0.5, 'synthetic', SYN),
  d('weather.severeMaxHours', 'Episode length (max)', 'Weather', 'h', 0.5, 24, 0.5, 'synthetic', SYN),
  d('weather.marginalDayProb', 'Marginal-weather days', 'Weather', 'prob./day', 0, 1, 0.01, 'synthetic', SYN),
  d('weather.marginalSpeedFactor', 'Marginal-weather speed factor', 'Weather', '×', 0.3, 1, 0.01, 'preliminary', PRELIM),
  d('weather.marginalEnergyFactor', 'Marginal-weather energy factor', 'Weather', '×', 1, 2, 0.01, 'preliminary', PRELIM),

  d('economics.droneCapexUsd', 'Drone acquisition cost', 'Economics', 'USD', 1000, 500000, 1000, 'preliminary', PRELIM),
  d('economics.droneLifeYears', 'Drone useful life', 'Economics', 'years', 0.5, 15, 0.5, 'preliminary', PRELIM),
  d('economics.droneMaintUsdPerFlightHour', 'Drone maintenance', 'Economics', 'USD/flight h', 0, 500, 1, 'preliminary', PRELIM),
  d('economics.chargerCapexUsd', 'Charger cost (one per drone)', 'Economics', 'USD', 0, 100000, 500, 'preliminary', PRELIM),
  d('economics.chargerLifeYears', 'Charger useful life', 'Economics', 'years', 1, 20, 1, 'preliminary', PRELIM),
  d('economics.electricityUsdPerKWh', 'Electricity price', 'Economics', 'USD/kWh', 0.02, 1, 0.01, 'preliminary', PRELIM),
  d('economics.operatorWageUsdPerHour', 'Remote operator wage', 'Economics', 'USD/h', 0, 200, 1, 'preliminary', PRELIM),
  d('economics.vanCapexUsd', 'Vehicle acquisition cost', 'Economics', 'USD', 5000, 300000, 1000, 'preliminary', PRELIM),
  d('economics.vanLifeYears', 'Vehicle useful life', 'Economics', 'years', 1, 20, 0.5, 'preliminary', PRELIM),
  d('economics.vanMaintUsdPerKm', 'Vehicle maintenance', 'Economics', 'USD/km', 0, 3, 0.01, 'preliminary', PRELIM),
  d('economics.fuelUsdPerL', 'Fuel price', 'Economics', 'USD/L', 0.2, 4, 0.01, 'preliminary', PRELIM),
  d('economics.driverWageUsdPerHour', 'Driver wage', 'Economics', 'USD/h', 0, 150, 1, 'preliminary', PRELIM),
  d('economics.driverPaidOverheadMin', 'Paid driver overhead per trip', 'Economics', 'min', 0, 120, 5, 'preliminary', PRELIM),
  d('economics.packagingUsdPerShipment', 'Packaging cost per shipment', 'Economics', 'USD', 0, 200, 1, 'preliminary', PRELIM),
  d('economics.holdingUsdPerUnitDayCenter', 'Holding cost at center', 'Economics', 'USD/unit-day', 0, 20, 0.1, 'preliminary', PRELIM),
  d('economics.holdingUsdPerUnitDayHospital', 'Holding cost at hospital', 'Economics', 'USD/unit-day', 0, 20, 0.1, 'preliminary', PRELIM),
  d('economics.rbcUnitCostUsd', 'RBC unit cost (wastage)', 'Economics', 'USD/unit', 0, 2000, 5, 'preliminary', PRELIM),

  d('emissions.dieselKgCO2ePerL', 'Diesel emission factor', 'Emissions', 'kg CO₂e/L', 1, 4, 0.01, 'literature', 'Combustion factor of roughly 10.2 kg CO₂ per U.S. gallon of diesel; reference to be confirmed (e.g., U.S. EPA emission factors for GHG inventories).'),
  d('emissions.gridKgCO2ePerKWh', 'Grid emission factor', 'Emissions', 'kg CO₂e/kWh', 0, 1.2, 0.01, 'preliminary', PRELIM + ' Region-specific value needed (e.g., EPA eGRID subregion).'),
  d('emissions.chargingEfficiency', 'Charging efficiency', 'Emissions', 'share', 0.5, 1, 0.01, 'preliminary', PRELIM),
];

export const PARAM_DEF_BY_KEY: Record<string, ParamDef> = Object.fromEntries(PARAM_DEFS.map((p) => [p.key, p]));

export function getParam(params: ModelParams, key: string): number {
  let cur: unknown = params;
  for (const part of key.split('.')) cur = (cur as Record<string, unknown>)[part];
  return cur as number;
}

/** Returns a deep copy of params with one scalar replaced. */
export function withParam(params: ModelParams, key: string, value: number): ModelParams {
  const copy = structuredClone(params);
  const parts = key.split('.');
  let cur = copy as unknown as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]] as Record<string, unknown>;
  cur[parts[parts.length - 1]] = value;
  return copy;
}

export function droneUnitCapacity(p: ModelParams['drone']): number {
  return Math.max(0, Math.floor((p.payloadKg - p.packagingKg + 1e-9) / p.unitWeightKg));
}
