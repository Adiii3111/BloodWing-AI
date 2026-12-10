/// <reference lib="webworker" />
// Runs experiments off the main thread so the interface stays responsive.

import { runExperiment, runFactorial, runGrid, runSensitivity, type ExperimentSpec, type FactorDef } from '../engine/analysis/experiment';

export type WorkerRequest =
  | { id: number; kind: 'experiment'; spec: ExperimentSpec }
  | { id: number; kind: 'sensitivity'; spec: ExperimentSpec; paramKey: string; values: number[] }
  | { id: number; kind: 'factorial'; spec: ExperimentSpec; factors: FactorDef[] }
  | { id: number; kind: 'grid'; spec: ExperimentSpec; keyA: string; valuesA: number[]; keyB: string; valuesB: number[] };

export type WorkerResponse =
  | { id: number; type: 'progress'; done: number; total: number; label: string }
  | { id: number; type: 'result'; result: unknown }
  | { id: number; type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  let last = 0;
  const progress = (done: number, total: number, label: string) => {
    const t = Date.now();
    if (t - last > 80 || done === total) {
      last = t;
      ctx.postMessage({ id: req.id, type: 'progress', done, total, label } satisfies WorkerResponse);
    }
  };
  try {
    let result: unknown;
    if (req.kind === 'experiment') result = runExperiment(req.spec, progress);
    else if (req.kind === 'sensitivity') result = runSensitivity(req.spec, req.paramKey, req.values, progress);
    else if (req.kind === 'grid') result = runGrid(req.spec, req.keyA, req.valuesA, req.keyB, req.valuesB, progress);
    else result = runFactorial(req.spec, req.factors, progress);
    ctx.postMessage({ id: req.id, type: 'result', result } satisfies WorkerResponse);
  } catch (e) {
    ctx.postMessage({ id: req.id, type: 'error', message: e instanceof Error ? e.message : String(e) } satisfies WorkerResponse);
  }
};
