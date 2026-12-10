import { defaultParams, type ModelParams } from '../src/engine/domain/params';
import { bostonNetwork } from '../src/engine/domain/network';
import { SCENARIO_BY_ID } from '../src/engine/domain/scenarios';
import { Simulation } from '../src/engine/sim/simulation';
import { extractRecord } from '../src/engine/analysis/record';
import { computeKpis } from '../src/engine/analysis/kpis';

/** Short-horizon parameters so the suite runs quickly. */
export function fastParams(mod?: (p: ModelParams) => void): ModelParams {
  const p = defaultParams();
  p.sim.horizonDays = 12;
  p.sim.warmupDays = 2;
  mod?.(p);
  return p;
}

export function runSim(scenarioId: string, p: ModelParams, seed = 7, replication = 0) {
  const sim = new Simulation({ params: p, network: bostonNetwork(), scenario: SCENARIO_BY_ID[scenarioId], seed, replication }).run();
  const record = extractRecord(sim);
  return { sim, record, kpis: computeKpis(record, p) };
}
