// Transparent cost and operational-emissions model.
//
// Boundary: the scheduled-transfusion distribution system — regional-center and hospital
// holding of RBC units, transport between them, and units that expire or are discarded
// anywhere in the system during the measurement window. Ownership is straight-line
// depreciation of the fleet available to the scenario (including contingency vans),
// prorated to the measurement window. Emissions are OPERATIONAL only: diesel combustion and
// grid electricity for charging. Vehicle manufacture, batteries, infrastructure and other
// lifecycle stages are not included.

import type { ModelParams } from '../domain/params';
import type { RunRecord } from './record';

export interface CostBreakdown {
  ownership: number;
  energy: number;
  maintenance: number;
  labor: number;
  packaging: number;
  transport: number;
  holding: number;
  wastage: number;
  total: number;
  perAppointment: number;
  perUnit: number;
}

export interface EmissionsBreakdown {
  fuelL: number;
  droneGridKWh: number;
  groundKg: number;
  droneKg: number;
  totalKg: number;
  perUnitKg: number;
  perAppointmentKg: number;
}

export function costs(r: RunRecord, p: ModelParams): CostBreakdown {
  const e = p.economics;
  const D = r.measureDays;
  const a = r.activity;
  const daysPerYear = 365;
  const ownership =
    r.fleet.drones * (e.droneCapexUsd / (e.droneLifeYears * daysPerYear)) * D +
    r.fleet.drones * (e.chargerCapexUsd / (e.chargerLifeYears * daysPerYear)) * D +
    r.fleet.vans * (e.vanCapexUsd / (e.vanLifeYears * daysPerYear)) * D;
  const gridKWh = a.droneEnergyWh / 1000 / p.emissions.chargingEfficiency;
  const energy = gridKWh * e.electricityUsdPerKWh + a.fuelL * e.fuelUsdPerL;
  const maintenance = (a.motionMin.drone / 60) * e.droneMaintUsdPerFlightHour + a.km.ground * e.vanMaintUsdPerKm;
  const operatorHours = r.fleet.drones > 0 ? Math.ceil(r.fleet.drones / p.drone.operatorRatio) * Math.max(0, p.drone.opEndHour - p.drone.opStartHour) * D : 0;
  const driverHours = a.busyMin.ground / 60 + (a.missions.ground * e.driverPaidOverheadMin) / 60;
  const labor = operatorHours * e.operatorWageUsdPerHour + driverHours * e.driverWageUsdPerHour;
  const packaging = (a.shipments.drone + a.shipments.ground) * e.packagingUsdPerShipment;
  const transport = ownership + energy + maintenance + labor + packaging;
  const holding = (r.inventory.centerUnitMin / 1440) * e.holdingUsdPerUnitDayCenter + (r.inventory.hospitalUnitMin / 1440) * e.holdingUsdPerUnitDayHospital;
  const wasted = r.inventory.expiredCenter + r.inventory.expiredHospital + r.inventory.discarded;
  const wastage = wasted * e.rbcUnitCostUsd;
  const total = transport + holding + wastage;
  return {
    ownership,
    energy,
    maintenance,
    labor,
    packaging,
    transport,
    holding,
    wastage,
    total,
    perAppointment: r.appts.fulfilled > 0 ? total / r.appts.fulfilled : NaN,
    perUnit: r.inventory.transfused > 0 ? total / r.inventory.transfused : NaN,
  };
}

export function emissions(r: RunRecord, p: ModelParams): EmissionsBreakdown {
  const gridKWh = r.activity.droneEnergyWh / 1000 / p.emissions.chargingEfficiency;
  const groundKg = r.activity.fuelL * p.emissions.dieselKgCO2ePerL;
  const droneKg = gridKWh * p.emissions.gridKgCO2ePerKWh;
  const totalKg = groundKg + droneKg;
  return {
    fuelL: r.activity.fuelL,
    droneGridKWh: gridKWh,
    groundKg,
    droneKg,
    totalKg,
    perUnitKg: r.inventory.transfused > 0 ? totalKg / r.inventory.transfused : NaN,
    perAppointmentKg: r.appts.fulfilled > 0 ? totalKg / r.appts.fulfilled : NaN,
  };
}
