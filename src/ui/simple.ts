// Plain-language layer over the research model: the four strategies shown on the main pages and
// the five headline outcomes. Everything maps onto existing scenario ids and KPI keys.

import { SCENARIO_BY_ID } from '../engine/domain/scenarios';

export interface SimpleStrategy {
  id: string;
  title: string;
  blurb: string;
  mode: 'ground' | 'drone';
}

export const BASELINE_ID = 'S1';

export const SIMPLE_STRATEGIES: SimpleStrategy[] = [
  { id: 'S1', title: 'Traditional ground delivery', blurb: 'Hospitals keep a stock of blood for scheduled patients and vans restock it every day. This is the comparison baseline.', mode: 'ground' },
  { id: 'S2', title: 'Just-in-time ground delivery', blurb: 'Blood is set aside for each appointment at the regional center and a van delivers it shortly before the transfusion.', mode: 'ground' },
  { id: 'S5', title: 'Just-in-time drone delivery', blurb: 'The same appointment-timed delivery, flown by drone, one hospital per flight. Vans step in when a drone cannot fly.', mode: 'drone' },
  { id: 'S6', title: 'Just-in-time drone milk-run', blurb: 'One drone visits several hospitals on a single flight before returning to base, within payload, battery and cold-chain limits.', mode: 'drone' },
];

export function strategyTitle(id: string): string {
  return SIMPLE_STRATEGIES.find((s) => s.id === id)?.title ?? SCENARIO_BY_ID[id]?.name ?? id;
}

export interface Outcome {
  key: string;
  title: string;
  unit: string;
  /** Rates are compared in percentage points rather than relative percent. */
  rate: boolean;
  better: 'lower' | 'higher';
  digits: number;
  what: string;
}

export const OUTCOMES: Outcome[] = [
  { key: 'leadTimeMean', title: 'Delivery lead time', unit: 'minutes', rate: false, better: 'lower', digits: 0, what: 'Average time from loading blood at the regional center to its arrival at the hospital.' },
  { key: 'fulfilmentRate', title: 'Scheduled transfusions fulfilled', unit: '% of appointments', rate: true, better: 'higher', digits: 1, what: 'Share of scheduled transfusions that took place (on time or within the maximum allowed wait).' },
  { key: 'wastageRate', title: 'Blood wastage', unit: '% of units used or lost', rate: true, better: 'lower', digits: 2, what: 'Share of red-cell units leaving the system that expired or were discarded.' },
  { key: 'costTotal', title: 'Total system cost', unit: 'USD over the measured period', rate: false, better: 'lower', digits: 0, what: 'Transport, inventory holding and wastage cost, using preliminary cost assumptions.' },
  { key: 'co2Total', title: 'Operational carbon emissions', unit: 'kg CO₂e', rate: false, better: 'lower', digits: 1, what: 'Fuel combustion for vans and grid electricity for drones. Not a lifecycle assessment.' },
];
