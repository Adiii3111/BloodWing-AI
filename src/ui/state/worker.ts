// Promise wrapper around the experiment worker. Each call gets its own worker so a
// long run can be cancelled by terminating it.

import type { WorkerRequest, WorkerResponse } from '../../workers/experiment.worker';

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
export type Job = DistributiveOmit<WorkerRequest, 'id'>;

export interface RunningJob<T> {
  promise: Promise<T>;
  cancel: () => void;
}

let nextId = 1;

export function runInWorker<T>(job: Job, onProgress?: (done: number, total: number, label: string) => void): RunningJob<T> {
  const worker = new Worker(new URL('../../workers/experiment.worker.ts', import.meta.url), { type: 'module' });
  const id = nextId++;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    reject = rej;
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress?.(m.done, m.total, m.label);
      else if (m.type === 'result') {
        worker.terminate();
        res(m.result as T);
      } else {
        worker.terminate();
        rej(new Error(m.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      rej(new Error(e.message || 'Worker failed'));
    };
  });
  worker.postMessage({ ...job, id } as WorkerRequest);
  return {
    promise,
    cancel: () => {
      worker.terminate();
      reject(new Error('Cancelled'));
    },
  };
}
