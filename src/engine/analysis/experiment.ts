// Experiment runner: scenarios × replications with common random numbers, statistical
// summaries, paired comparisons, one-factor sensitivity sweeps and 2^k factorial designs.

import { pairedComparison, summarize, type PairedComparison, type Summary } from '../core/stats';
import type { ModelParams } from '../domain/params';
import { withParam } from '../domain/params';
import { SCENARIO_BY_ID } from '../domain/scenarios';
import type { Network } from '../domain/types';
import { generateDemand } from '../sim/demand';
import { Simulation } from '../sim/simulation';
import { computeKpis, KPI_DEFS, type KpiValues } from './kpis';
import { extractRecord, type RunRecord } from './record';

export const MODEL_VERSION = '2.0.0';

export interface ExperimentSpec {
  name: string;
  params: ModelParams;
  network: Network;
  scenarioIds: string[];
  replications: number;
  seed: number;
}

export interface ReplicationResult {
  scenarioId: string;
  replication: number;
  record: RunRecord;
  kpis: KpiValues;
  runtimeMs: number;
}

export interface ExperimentResult {
  spec: ExperimentSpec;
  modelVersion: string;
  createdAt: string;
  results: ReplicationResult[];
  runtimeMs: number;
}

export type Progress = (done: number, total: number, label: string) => void;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** One replication of one scenario, with optionally shared demand. */
export function runReplication(params: ModelParams, network: Network, scenarioId: string, seed: number, replication: number, demand?: ReturnType<typeof generateDemand>): ReplicationResult {
  const t0 = now();
  const sim = new Simulation({ params, network, scenario: SCENARIO_BY_ID[scenarioId], seed, replication, demand }).run();
  const record = extractRecord(sim);
  return { scenarioId, replication, record, kpis: computeKpis(record, params), runtimeMs: now() - t0 };
}

export function runExperiment(spec: ExperimentSpec, onProgress?: Progress): ExperimentResult {
  const t0 = now();
  const results: ReplicationResult[] = [];
  const total = spec.replications * spec.scenarioIds.length;
  let done = 0;
  for (let rep = 0; rep < spec.replications; rep++) {
    // Common random numbers: one demand realisation per replication, shared by every scenario.
    const demand = generateDemand(spec.params, spec.network, spec.seed, rep);
    for (const sid of spec.scenarioIds) {
      results.push(runReplication(spec.params, spec.network, sid, spec.seed, rep, demand));
      done++;
      onProgress?.(done, total, `${sid} · replication ${rep + 1}/${spec.replications}`);
    }
  }
  return { spec, modelVersion: MODEL_VERSION, createdAt: new Date().toISOString(), results, runtimeMs: now() - t0 };
}

/** Recompute KPIs (e.g. after changing economic parameters) without re-simulating. */
export function recomputeKpis(results: ReplicationResult[], params: ModelParams): ReplicationResult[] {
  return results.map((r) => ({ ...r, kpis: computeKpis(r.record, params) }));
}

export type ScenarioSummary = Record<string, Summary>;

export function summarizeByScenario(results: ReplicationResult[]): Record<string, ScenarioSummary> {
  const out: Record<string, ScenarioSummary> = {};
  const ids = [...new Set(results.map((r) => r.scenarioId))];
  for (const sid of ids) {
    const rs = results.filter((r) => r.scenarioId === sid);
    out[sid] = {};
    for (const def of KPI_DEFS) out[sid][def.key] = summarize(rs.map((r) => r.kpis[def.key]));
  }
  return out;
}

/** Paired comparison of every scenario against a baseline, replication by replication. */
export function compareToBaseline(results: ReplicationResult[], baselineId: string): Record<string, Record<string, PairedComparison>> {
  const out: Record<string, Record<string, PairedComparison>> = {};
  const base = results.filter((r) => r.scenarioId === baselineId).sort((a, b) => a.replication - b.replication);
  const ids = [...new Set(results.map((r) => r.scenarioId))].filter((s) => s !== baselineId);
  for (const sid of ids) {
    const rs = results.filter((r) => r.scenarioId === sid).sort((a, b) => a.replication - b.replication);
    const reps = rs.map((r) => r.replication).filter((rep) => base.some((b) => b.replication === rep));
    out[sid] = {};
    for (const def of KPI_DEFS) {
      const t = reps.map((rep) => rs.find((r) => r.replication === rep)!.kpis[def.key]);
      const b = reps.map((rep) => base.find((r) => r.replication === rep)!.kpis[def.key]);
      out[sid][def.key] = pairedComparison(t, b);
    }
  }
  return out;
}

export interface SensitivityPoint {
  value: number;
  scenarioId: string;
  summary: Record<string, Summary>;
  results: ReplicationResult[];
}

export function runSensitivity(spec: ExperimentSpec, paramKey: string, values: number[], onProgress?: Progress): SensitivityPoint[] {
  const out: SensitivityPoint[] = [];
  const total = values.length * spec.replications * spec.scenarioIds.length;
  let done = 0;
  for (const value of values) {
    const params = withParam(spec.params, paramKey, value);
    const res = runExperiment({ ...spec, params }, () => {
      done++;
      onProgress?.(done, total, `${paramKey} = ${value}`);
    });
    for (const sid of spec.scenarioIds) {
      const rs = res.results.filter((r) => r.scenarioId === sid);
      out.push({ value, scenarioId: sid, summary: Object.fromEntries(KPI_DEFS.map((d) => [d.key, summarize(rs.map((r) => r.kpis[d.key]))])), results: rs });
    }
  }
  return out;
}

export interface GridPoint {
  a: number;
  b: number;
  scenarioId: string;
  summary: Record<string, Summary>;
}

/** Two-parameter grid (for sensitivity heatmaps), with common random numbers across cells. */
export function runGrid(spec: ExperimentSpec, keyA: string, valuesA: number[], keyB: string, valuesB: number[], onProgress?: Progress): GridPoint[] {
  const out: GridPoint[] = [];
  const total = valuesA.length * valuesB.length * spec.replications * spec.scenarioIds.length;
  let done = 0;
  for (const a of valuesA) {
    for (const b of valuesB) {
      const params = withParam(withParam(spec.params, keyA, a), keyB, b);
      const res = runExperiment({ ...spec, params }, () => {
        done++;
        onProgress?.(done, total, `${keyA} = ${a}, ${keyB} = ${b}`);
      });
      for (const sid of spec.scenarioIds) {
        const rs = res.results.filter((r) => r.scenarioId === sid);
        out.push({ a, b, scenarioId: sid, summary: Object.fromEntries(KPI_DEFS.map((d) => [d.key, summarize(rs.map((r) => r.kpis[d.key]))])) });
      }
    }
  }
  return out;
}

export interface FactorDef {
  key: string;
  low: number;
  high: number;
}

export interface FactorialRun {
  levels: number[]; // −1 / +1 per factor
  scenarioId: string;
  means: KpiValues;
  results: ReplicationResult[];
}

export interface FactorialEffects {
  scenarioId: string;
  kpi: string;
  main: { factor: string; effect: number; halfWidth: number }[];
  interactions: { factors: [string, string]; effect: number }[];
}

/** Full 2^k factorial (k ≤ 4) with the same replications (and random numbers) at every design point. */
export function runFactorial(spec: ExperimentSpec, factors: FactorDef[], onProgress?: Progress): FactorialRun[] {
  if (factors.length < 1 || factors.length > 4) throw new Error('Use between 1 and 4 factors.');
  const points = 1 << factors.length;
  const runs: FactorialRun[] = [];
  const total = points * spec.replications * spec.scenarioIds.length;
  let done = 0;
  for (let pt = 0; pt < points; pt++) {
    const levels = factors.map((_, i) => ((pt >> i) & 1 ? 1 : -1));
    let params = spec.params;
    factors.forEach((f, i) => (params = withParam(params, f.key, levels[i] > 0 ? f.high : f.low)));
    const res = runExperiment({ ...spec, params }, () => {
      done++;
      onProgress?.(done, total, `design point ${pt + 1}/${points}`);
    });
    for (const sid of spec.scenarioIds) {
      const rs = res.results.filter((r) => r.scenarioId === sid);
      const means = Object.fromEntries(KPI_DEFS.map((d) => [d.key, summarize(rs.map((r) => r.kpis[d.key])).mean]));
      runs.push({ levels, scenarioId: sid, means, results: rs });
    }
  }
  return runs;
}

/**
 * Main effects (mean at +1 minus mean at −1) with replication-based CI half-widths, and
 * two-factor interaction effects, per scenario and KPI.
 */
export function factorialEffects(runs: FactorialRun[], factors: FactorDef[], kpi: string): FactorialEffects[] {
  const out: FactorialEffects[] = [];
  for (const sid of [...new Set(runs.map((r) => r.scenarioId))]) {
    const rs = runs.filter((r) => r.scenarioId === sid);
    const nRep = Math.min(...rs.map((r) => r.results.length));
    const main = factors.map((f, i) => {
      // Effect per replication (same random numbers at every point), then a t-interval.
      const perRep: number[] = [];
      for (let rep = 0; rep < nRep; rep++) {
        let hi = 0;
        let lo = 0;
        let nh = 0;
        let nl = 0;
        for (const r of rs) {
          const v = r.results[rep].kpis[kpi];
          if (!Number.isFinite(v)) continue;
          if (r.levels[i] > 0) {
            hi += v;
            nh++;
          } else {
            lo += v;
            nl++;
          }
        }
        if (nh && nl) perRep.push(hi / nh - lo / nl);
      }
      const s = summarize(perRep);
      return { factor: f.key, effect: s.mean, halfWidth: s.halfWidth };
    });
    const interactions: FactorialEffects['interactions'] = [];
    for (let i = 0; i < factors.length; i++)
      for (let j = i + 1; j < factors.length; j++) {
        let acc = 0;
        let n = 0;
        for (const r of rs) {
          const v = r.means[kpi];
          if (!Number.isFinite(v)) continue;
          acc += r.levels[i] * r.levels[j] * v;
          n++;
        }
        interactions.push({ factors: [factors[i].key, factors[j].key], effect: n ? (2 * acc) / n : NaN });
      }
    out.push({ scenarioId: sid, kpi, main, interactions });
  }
  return out;
}
