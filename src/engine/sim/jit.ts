// Just-in-time scheduling: work backward from the scheduled transfusion.
//
//   transfusion ← hospital pre-transfusion preparation ← receiving & verification
//               ← operational safety buffer ← (delivery deadline = latest arrival)
//               ← transport ← loading ← regional-center preparation
//
// The hospital's clinical steps are never skipped or shortened by the transport mode.

import type { ModelParams } from '../domain/params';
import type { Mode } from '../domain/types';
import type { TravelModel } from '../routing/travel';

export interface JitTimeline {
  mode: Mode;
  appointment: number;
  /** Receiving and verification must be complete by now so pre-transfusion steps can start. */
  requiredReceipt: number;
  /** Delivery deadline: latest arrival at the hospital. */
  latestArrival: number;
  earliestArrival: number;
  plannedTravelMin: number;
  latestDispatch: number;
  latestLoadStart: number;
  latestCenterPrepStart: number;
  steps: { key: string; label: string; start: number; end: number; kind: 'center' | 'transport' | 'buffer' | 'hospital' | 'clinical' }[];
  feasibleFrom: (now: number) => boolean;
}

export function deliveryWindow(apptTime: number, params: ModelParams): { requiredReceipt: number; latest: number; earliest: number } {
  const requiredReceipt = apptTime - params.hospital.prepMin;
  const latest = requiredReceipt - params.hospital.receivingMin - params.jit.safetyBufferMin;
  return { requiredReceipt, latest, earliest: latest - params.jit.maxEarlyArrivalMin };
}

/** Planned direct-trip travel time from the regional center to a hospital, arriving by `arriveBy`. */
export function plannedDirectTravel(siteIdx: number, mode: Mode, arriveBy: number, travel: TravelModel): number {
  const c = travel.centerIdx;
  if (mode === 'drone') return travel.droneMin(c, siteIdx, arriveBy - 30, true);
  // Time-dependent: iterate so the departure time used for speed matches the travel time.
  let tt = travel.groundMin(c, siteIdx, arriveBy - 30, true);
  for (let k = 0; k < 3; k++) tt = travel.groundMin(c, siteIdx, arriveBy - tt, true);
  return tt;
}

export function jitTimeline(apptTime: number, siteIdx: number, mode: Mode, travel: TravelModel, params: ModelParams): JitTimeline {
  const w = deliveryWindow(apptTime, params);
  const tt = plannedDirectTravel(siteIdx, mode, w.latest, travel);
  const latestDispatch = w.latest - tt;
  const latestLoadStart = latestDispatch - params.center.loadingMin;
  const latestCenterPrepStart = latestLoadStart - params.center.prepMin;
  const steps: JitTimeline['steps'] = [
    { key: 'prep', label: 'Regional center preparation', start: latestCenterPrepStart, end: latestLoadStart, kind: 'center' },
    { key: 'load', label: 'Loading', start: latestLoadStart, end: latestDispatch, kind: 'center' },
    { key: 'travel', label: mode === 'drone' ? 'Flight (planned)' : 'Road transport (planned)', start: latestDispatch, end: w.latest, kind: 'transport' },
    { key: 'buffer', label: 'Operational safety buffer', start: w.latest, end: w.latest + params.jit.safetyBufferMin, kind: 'buffer' },
    { key: 'receive', label: 'Receiving & verification', start: w.requiredReceipt - params.hospital.receivingMin, end: w.requiredReceipt, kind: 'hospital' },
    { key: 'clinical', label: 'Pre-transfusion preparation', start: w.requiredReceipt, end: apptTime, kind: 'clinical' },
  ];
  return {
    mode,
    appointment: apptTime,
    requiredReceipt: w.requiredReceipt,
    latestArrival: w.latest,
    earliestArrival: w.earliest,
    plannedTravelMin: tt,
    latestDispatch,
    latestLoadStart,
    latestCenterPrepStart,
    steps,
    feasibleFrom: (now: number) => now <= latestCenterPrepStart,
  };
}
