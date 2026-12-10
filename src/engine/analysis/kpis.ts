// KPI framework: every indicator's definition, units, numerator, denominator and boundary.

import { mean, percentile } from '../core/stats';
import type { ModelParams } from '../domain/params';
import { droneUnitCapacity } from '../domain/params';
import { costs, emissions } from './economics';
import type { RunRecord } from './record';

export type KpiGroup = 'Operational' | 'Inventory' | 'Transportation' | 'Economic' | 'Environmental';

export interface KpiDef {
  key: string;
  label: string;
  group: KpiGroup;
  unit: string;
  numerator: string;
  denominator: string;
  definition: string;
  better: 'higher' | 'lower' | 'neutral';
  digits: number;
}

const k = (key: string, label: string, group: KpiGroup, unit: string, numerator: string, denominator: string, definition: string, better: KpiDef['better'], digits = 1): KpiDef => ({
  key,
  label,
  group,
  unit,
  numerator,
  denominator,
  definition,
  better,
  digits,
});

const WIN = 'Measured over the measurement window (after warm-up).';

export const KPI_DEFS: KpiDef[] = [
  k('leadTimeMean', 'Mean delivery lead time', 'Operational', 'min', 'Σ (hospital arrival − loading start)', 'Deliveries arriving in the window', `Transport lead time from the start of loading at the regional center to arrival at the hospital. ${WIN}`, 'lower'),
  k('leadTimeP50', 'Median delivery lead time', 'Operational', 'min', '50th percentile of lead times', '—', 'Median of the delivery lead times above.', 'lower'),
  k('leadTimeP90', '90th-percentile lead time', 'Operational', 'min', '90th percentile of lead times', '—', 'Tail of the delivery lead-time distribution.', 'lower'),
  k('onTimeDeliveryRate', 'On-time delivery rate', 'Operational', '%', 'Deliveries arriving by their delivery deadline', 'Deliveries arriving in the window', 'Share of deliveries that arrive no later than the latest arrival time computed by the JIT engine (replenishment: the end of the delivery window).', 'higher'),
  k('fulfilmentRate', 'Scheduled transfusion fulfilment', 'Operational', '%', 'Appointments transfused (on time or within the maximum wait)', 'Non-cancelled appointments scheduled in the window', 'Share of scheduled transfusions that took place. Appointments delayed beyond the maximum patient wait count as unfulfilled.', 'higher'),
  k('onTimeFulfilmentRate', 'On-time fulfilment', 'Operational', '%', 'Appointments started with no delivery-related delay', 'Non-cancelled appointments scheduled in the window', 'Share of appointments whose blood was ready so the transfusion started at its scheduled time.', 'higher'),
  k('unfulfilled', 'Unfulfilled appointments', 'Operational', 'count', 'Appointments not transfused within the maximum wait', '—', 'Count of scheduled appointments that could not be served, for any reason (stock, transport, deadline).', 'lower', 0),
  k('waitMean', 'Mean delivery-related wait', 'Operational', 'min', 'Σ (transfusion start − scheduled time)', 'Fulfilled appointments', 'Patient waiting attributable to late blood (the model has no other source of delay).', 'lower'),
  k('waitP95', '95th-percentile wait', 'Operational', 'min', '95th percentile of waits', '—', 'Tail of the delivery-related patient wait.', 'lower'),
  k('missionCompletion', 'Mission completion rate', 'Operational', '%', 'Missions flown or driven to completion', 'Missions completed + missions aborted at departure', 'Aborts are caused by weather, pre-flight failures or all deliveries being cancelled.', 'higher'),
  k('contingencyShare', 'Contingency deliveries', 'Operational', '%', 'Deliveries carried by the ground contingency fleet', 'Deliveries arriving in the window', 'Drone scenarios only: share of deliveries that fell back to ground transport.', 'neutral'),

  k('centerInvAvg', 'Mean regional-center inventory', 'Inventory', 'units', '∫ (available + reserved units at the center) dt', 'Window length', 'Time-weighted average stock at the regional center, including units held for other customers.', 'neutral'),
  k('hospitalInvAvg', 'Mean scheduled-transfusion hospital inventory', 'Inventory', 'units', '∫ (units at hospitals for scheduled transfusions) dt', 'Window length', 'Time-weighted average of units held at hospitals for the scheduled-transfusion programme. Emergency reserves are outside the model.', 'lower'),
  k('hospitalDwellMean', 'Mean hospital holding duration', 'Inventory', 'h', 'Σ (transfusion − hospital arrival)', 'Units transfused in the window', 'How long a unit waits at the hospital before use.', 'lower'),
  k('turnover', 'Hospital inventory turnover', 'Inventory', 'turns / 30 d', 'Units transfused × 30 / window days', 'Mean hospital inventory', 'How many times the scheduled-transfusion hospital stock turns over per 30 days.', 'higher'),
  k('expiredUnits', 'Expired units', 'Inventory', 'units', 'Units reaching expiry anywhere in the system', '—', 'Includes regional-center expiries (which also depend on other-customer demand).', 'lower', 0),
  k('expiredHospital', 'Expired at hospitals', 'Inventory', 'units', 'Units expiring at hospitals', '—', 'Scheduled-transfusion stock lost to expiry at hospitals.', 'lower', 0),
  k('wastageRate', 'Blood wastage rate', 'Inventory', '%', 'Expired + discarded units', 'Transfused + issued to other demand + expired + discarded', 'Share of units leaving the system in the window that were wasted.', 'lower', 2),
  k('unusedReserved', 'Unused reserved units', 'Inventory', 'units', 'Units reserved or delivered for an appointment and later released', '—', 'Caused by cancellations, quantity reductions and unfulfilled appointments.', 'lower', 0),
  k('returnedUnits', 'Returned units', 'Inventory', 'units', 'Units sent back from hospitals to the center', '—', 'Accepted back into stock or discarded after cold-chain review.', 'neutral', 0),

  k('missions', 'Total missions', 'Transportation', 'missions', 'Completed missions (all modes)', '—', 'Missions whose loading started in the window.', 'neutral', 0),
  k('km', 'Total distance', 'Transportation', 'km', 'Σ route km (all modes)', '—', 'Ground km are circuity-adjusted estimates; drone km follow hypothetical corridors.', 'lower', 0),
  k('stopsPerMission', 'Stops per mission', 'Transportation', 'stops', 'Σ hospital stops', 'Missions', 'Average consolidation achieved.', 'neutral', 2),
  k('payloadUtil', 'Payload utilisation', 'Transportation', '%', 'Mean units carried per mission', 'Vehicle unit capacity', 'Mission-weighted average across modes.', 'higher'),
  k('fleetUtil', 'Fleet utilisation', 'Transportation', '%', 'Σ vehicle busy time (loading → ready again)', 'Fleet size × window length', 'Busy time includes travel, unloading, turnaround and charging.', 'neutral'),
  k('batteryUtil', 'Battery use per mission', 'Transportation', '%', 'Mean mission energy', 'Battery capacity', 'Drone missions only.', 'neutral'),
  k('chargeHours', 'Charging time', 'Transportation', 'h', 'Σ charging time after missions', '—', 'Drone missions only.', 'neutral'),
  k('consolidationSavings', 'Consolidation savings', 'Transportation', '%', 'Σ direct round-trip km − Σ actual km', 'Σ direct round-trip km', 'Distance saved relative to serving every stop with its own round trip.', 'higher'),
  k('emptyReturnKm', 'Empty return distance', 'Transportation', 'km', 'Σ km of final legs back to base', '—', 'Distance driven or flown with no blood on board.', 'lower', 0),

  k('costTransport', 'Transportation cost', 'Economic', 'USD', 'Ownership + energy + maintenance + labour + packaging', '—', 'See the economics model for each component.', 'lower', 0),
  k('costOwnership', 'Fleet ownership', 'Economic', 'USD', 'Straight-line depreciation of fleet and chargers', '—', 'Prorated to the window.', 'lower', 0),
  k('costEnergy', 'Energy cost', 'Economic', 'USD', 'Electricity + fuel', '—', '', 'lower', 0),
  k('costMaintenance', 'Maintenance cost', 'Economic', 'USD', 'Drone flight hours × rate + van km × rate', '—', '', 'lower', 0),
  k('costLabor', 'Labour cost', 'Economic', 'USD', 'Remote-operator shifts + driver hours', '—', 'Operators are paid for the full operating window; drivers for mission time plus overhead.', 'lower', 0),
  k('costPackaging', 'Packaging cost', 'Economic', 'USD', 'Shipments × cost per shipment', '—', 'One shipper per drone mission; one per van stop.', 'lower', 0),
  k('costHolding', 'Inventory holding cost', 'Economic', 'USD', 'Center unit-days × rate + hospital unit-days × rate', '—', 'Centralising inventory moves holding cost to the center; it does not remove it.', 'lower', 0),
  k('costWastage', 'Wastage cost', 'Economic', 'USD', 'Wasted units × unit cost', '—', '', 'lower', 0),
  k('costTotal', 'Total system cost', 'Economic', 'USD', 'Transport + holding + wastage', '—', 'Over the measurement window.', 'lower', 0),
  k('costPerAppointment', 'Cost per fulfilled appointment', 'Economic', 'USD', 'Total system cost', 'Fulfilled appointments', '', 'lower', 2),
  k('costPerUnit', 'Cost per delivered unit', 'Economic', 'USD', 'Total system cost', 'Units transfused', '', 'lower', 2),

  k('fuelL', 'Ground fuel consumption', 'Environmental', 'L', 'Σ km × L/100 km ÷ 100', '—', '', 'lower', 1),
  k('droneKWh', 'Drone electricity', 'Environmental', 'kWh', 'Σ mission energy ÷ charging efficiency', '—', 'Energy drawn from the grid.', 'lower', 2),
  k('co2Ground', 'Ground CO₂e (operational)', 'Environmental', 'kg', 'Fuel × emission factor', '—', 'Combustion only.', 'lower', 1),
  k('co2Drone', 'Drone CO₂e (operational)', 'Environmental', 'kg', 'Grid kWh × grid factor', '—', 'Electricity generation only.', 'lower', 2),
  k('co2Total', 'Total transport CO₂e (operational)', 'Environmental', 'kg', 'Ground + drone operational emissions', '—', 'Not a lifecycle assessment.', 'lower', 1),
  k('co2PerUnit', 'CO₂e per delivered unit', 'Environmental', 'kg', 'Total operational CO₂e', 'Units transfused', '', 'lower', 3),
  k('co2PerAppointment', 'CO₂e per fulfilled appointment', 'Environmental', 'kg', 'Total operational CO₂e', 'Fulfilled appointments', '', 'lower', 3),
];

export const KPI_BY_KEY: Record<string, KpiDef> = Object.fromEntries(KPI_DEFS.map((x) => [x.key, x]));

export type KpiValues = Record<string, number>;

const pct = (num: number, den: number) => (den > 0 ? (100 * num) / den : NaN);

export function computeKpis(r: RunRecord, p: ModelParams): KpiValues {
  const a = r.activity;
  const missions = a.missions.drone + a.missions.ground;
  const measureMin = r.measureDays * 1440;
  const hospitalInvAvg = r.inventory.hospitalUnitMin / measureMin;
  const wasted = r.inventory.expiredCenter + r.inventory.expiredHospital + r.inventory.discarded;
  const out = r.inventory.transfused + r.inventory.issuedOther + wasted;
  const capDrone = Math.max(1, droneUnitCapacity(p.drone));
  const capGround = p.ground.capacityUnits;
  const payloadUtil = missions > 0 ? (100 * (a.unitsCarried.drone / capDrone + a.unitsCarried.ground / capGround)) / missions : NaN;
  const fleet = r.fleet.drones + r.fleet.vans;
  const c = costs(r, p);
  const em = emissions(r, p);
  const directKm = a.directKm.drone + a.directKm.ground;
  const km = a.km.drone + a.km.ground;
  return {
    leadTimeMean: mean(r.deliveries.leadTimes),
    leadTimeP50: percentile(r.deliveries.leadTimes, 0.5),
    leadTimeP90: percentile(r.deliveries.leadTimes, 0.9),
    onTimeDeliveryRate: pct(r.deliveries.onTime, r.deliveries.delivered),
    fulfilmentRate: pct(r.appts.fulfilled, r.appts.scheduled),
    onTimeFulfilmentRate: pct(r.appts.fulfilledOnTime, r.appts.scheduled),
    unfulfilled: r.appts.unfulfilled,
    waitMean: r.appts.waits.length ? mean(r.appts.waits) : 0,
    waitP95: r.appts.waits.length ? percentile(r.appts.waits, 0.95) : 0,
    missionCompletion: pct(missions, missions + a.abortedMissions),
    contingencyShare: pct(r.deliveries.contingency, r.deliveries.delivered),
    centerInvAvg: r.inventory.centerUnitMin / measureMin,
    hospitalInvAvg,
    hospitalDwellMean: r.inventory.hospitalDwellMin.length ? mean(r.inventory.hospitalDwellMin) / 60 : NaN,
    turnover: hospitalInvAvg > 0 ? (r.inventory.transfused * 30) / r.measureDays / hospitalInvAvg : NaN,
    expiredUnits: r.inventory.expiredCenter + r.inventory.expiredHospital,
    expiredHospital: r.inventory.expiredHospital,
    wastageRate: pct(wasted, out),
    unusedReserved: r.inventory.releasedReserved,
    returnedUnits: r.inventory.returnsAccepted + r.inventory.returnsDiscarded,
    missions,
    km,
    stopsPerMission: missions > 0 ? (a.stops.drone + a.stops.ground) / missions : NaN,
    payloadUtil,
    fleetUtil: fleet > 0 ? pct(a.busyMin.drone + a.busyMin.ground, fleet * measureMin) : NaN,
    batteryUtil: a.missions.drone > 0 ? a.missionEnergyPctSum / a.missions.drone : NaN,
    chargeHours: a.droneChargeMin / 60,
    consolidationSavings: pct(directKm - km, directKm),
    emptyReturnKm: a.emptyReturnKm.drone + a.emptyReturnKm.ground,
    costTransport: c.transport,
    costOwnership: c.ownership,
    costEnergy: c.energy,
    costMaintenance: c.maintenance,
    costLabor: c.labor,
    costPackaging: c.packaging,
    costHolding: c.holding,
    costWastage: c.wastage,
    costTotal: c.total,
    costPerAppointment: c.perAppointment,
    costPerUnit: c.perUnit,
    fuelL: em.fuelL,
    droneKWh: em.droneGridKWh,
    co2Ground: em.groundKg,
    co2Drone: em.droneKg,
    co2Total: em.totalKg,
    co2PerUnit: em.perUnitKg,
    co2PerAppointment: em.perAppointmentKg,
  };
}
