// Shared application state. Every section reads the same configuration, the same live
// simulation and the same experiment results, so numbers agree across the interface.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { defaultParams, type ModelParams } from '../../engine/domain/params';
import { bostonNetwork, validateNetwork } from '../../engine/domain/network';
import { SCENARIO_BY_ID } from '../../engine/domain/scenarios';
import type { Network } from '../../engine/domain/types';
import { Simulation } from '../../engine/sim/simulation';
import type { ExperimentResult } from '../../engine/analysis/experiment';
import { MODEL_VERSION } from '../../engine/analysis/experiment';

export interface Config {
  params: ModelParams;
  network: Network;
  scenarioId: string;
  seed: number;
  replication: number;
}

export interface SavedConfig extends Config {
  modelVersion: string;
  savedAt: string;
}

const STORAGE_KEY = 'bloodwing.config.v2';

function defaultConfig(): Config {
  return { params: defaultParams(), network: bostonNetwork(), scenarioId: 'S6', seed: 2026, replication: 0 };
}

/** Merge a stored or imported config onto defaults, so new parameters get default values. */
export function mergeConfig(raw: unknown): Config {
  const base = defaultConfig();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Config>;
  const params = structuredClone(base.params) as unknown as Record<string, Record<string, unknown>>;
  const rp = (r.params ?? {}) as unknown as Record<string, unknown>;
  for (const g of Object.keys(params)) {
    const src = rp[g];
    if (src && typeof src === 'object' && !Array.isArray(src)) {
      for (const k of Object.keys(params[g])) {
        const v = (src as Record<string, unknown>)[k];
        if (v !== undefined && typeof v === typeof params[g][k]) params[g][k] = v;
      }
    }
  }
  const network = r.network && Array.isArray(r.network.facilities) && validateNetwork(r.network).length === 0 ? r.network : base.network;
  return {
    params: params as unknown as ModelParams,
    network,
    scenarioId: r.scenarioId && SCENARIO_BY_ID[r.scenarioId] ? r.scenarioId : base.scenarioId,
    seed: Number.isFinite(r.seed) ? Number(r.seed) : base.seed,
    replication: Number.isFinite(r.replication) ? Number(r.replication) : 0,
  };
}

function loadConfig(): Config {
  try {
    const s = localStorage.getItem(STORAGE_KEY);
    if (s) return mergeConfig(JSON.parse(s));
  } catch {
    /* storage unavailable or corrupt: fall back to defaults */
  }
  return defaultConfig();
}

function saveConfig(c: Config) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

function buildSim(c: Config): Simulation {
  return new Simulation({ params: c.params, network: c.network, scenario: SCENARIO_BY_ID[c.scenarioId], seed: c.seed, replication: c.replication, recordEvents: true });
}

interface Store {
  config: Config;
  setParams: (f: (p: ModelParams) => void) => void;
  setNetwork: (n: Network) => void;
  setScenario: (id: string) => void;
  setSeed: (seed: number, replication?: number) => void;
  replaceConfig: (c: Config) => void;
  resetConfig: () => void;
  exportConfig: () => SavedConfig;
  /** The live simulation (one replication of the selected scenario). */
  sim: Simulation;
  tick: number;
  playing: boolean;
  setPlaying: (b: boolean) => void;
  speed: number;
  setSpeed: (s: number) => void;
  step: (minutes: number) => void;
  runToEnd: () => void;
  resetSim: () => void;
  refresh: () => void;
  experiment: ExperimentResult | null;
  setExperiment: (e: ExperimentResult | null) => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Config>(loadConfig);
  const [sim, setSim] = useState<Simulation>(() => buildSim(config));
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(120); // simulated minutes per real second
  const [experiment, setExperiment] = useState<ExperimentResult | null>(null);
  const simRef = useRef(sim);
  simRef.current = sim;

  // Any configuration change rebuilds the live simulation from t = 0.
  const firstRender = useRef(true);
  useEffect(() => {
    saveConfig(config);
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setPlaying(false);
    setSim(buildSim(config));
    setTick((t) => t + 1);
  }, [config]);

  // Animation loop: advances the event-driven model by real elapsed time × speed.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let lastRender = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      const s = simRef.current;
      s.runUntil(s.now + dt * speed);
      if (s.now >= s.endTime) {
        setPlaying(false);
        setTick((t) => t + 1);
        return;
      }
      if (now - lastRender > 66) {
        lastRender = now;
        setTick((t) => t + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  const setParams = useCallback((f: (p: ModelParams) => void) => {
    setConfig((c) => {
      const params = structuredClone(c.params);
      f(params);
      return { ...c, params };
    });
  }, []);

  const step = useCallback((m: number) => {
    const s = simRef.current;
    s.runUntil(s.now + m);
    setTick((t) => t + 1);
  }, []);

  const runToEnd = useCallback(() => {
    setPlaying(false);
    simRef.current.run();
    setTick((t) => t + 1);
  }, []);

  const resetSim = useCallback(() => {
    setPlaying(false);
    setConfig((c) => ({ ...c }));
  }, []);

  const value = useMemo<Store>(
    () => ({
      config,
      setParams,
      setNetwork: (network) => setConfig((c) => ({ ...c, network })),
      setScenario: (scenarioId) => setConfig((c) => ({ ...c, scenarioId })),
      setSeed: (seed, replication) => setConfig((c) => ({ ...c, seed, replication: replication ?? c.replication })),
      replaceConfig: (c) => setConfig(mergeConfig(c)),
      resetConfig: () => setConfig(defaultConfig()),
      exportConfig: () => ({ ...config, modelVersion: MODEL_VERSION, savedAt: new Date().toISOString() }),
      sim,
      tick,
      playing,
      setPlaying,
      speed,
      setSpeed,
      step,
      runToEnd,
      resetSim,
      refresh: () => setTick((t) => t + 1),
      experiment,
      setExperiment,
    }),
    [config, setParams, sim, tick, playing, speed, step, runToEnd, resetSim, experiment],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}
