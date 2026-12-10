import type { ScenarioDef } from './types';

// The six research configurations, plus one hybrid. They differ ONLY in transport mode and
// distribution strategy; demand, supply, network, horizon and random inputs are shared.

export const SCENARIOS: ScenarioDef[] = [
  {
    id: 'S1',
    name: 'Ground · Traditional replenishment',
    short: 'S1 Ground · Replenish',
    strategy: 'replenishment',
    mode: 'ground',
    groundBackup: 'none',
    description: 'Hospitals hold scheduled-transfusion stock at base-stock levels; daily replenishment by van, routed as a milk run.',
  },
  {
    id: 'S2',
    name: 'Ground · JIT direct',
    short: 'S2 Ground · JIT direct',
    strategy: 'jit-direct',
    mode: 'ground',
    groundBackup: 'none',
    description: 'Units reserved per appointment at the regional center; one van trip per delivery, timed backward from the transfusion.',
  },
  {
    id: 'S3',
    name: 'Ground · JIT milk-run',
    short: 'S3 Ground · JIT milk-run',
    strategy: 'jit-milkrun',
    mode: 'ground',
    groundBackup: 'none',
    description: 'Appointment-driven deliveries consolidated into multi-hospital van routes by the CVRPTW optimizer.',
  },
  {
    id: 'S4',
    name: 'Drone · Traditional replenishment',
    short: 'S4 Drone · Replenish',
    strategy: 'replenishment',
    mode: 'drone',
    groundBackup: 'contingency',
    description: 'Base-stock replenishment flown by drone (many sorties because of payload limits); ground vehicles only as contingency.',
  },
  {
    id: 'S5',
    name: 'Drone · JIT direct',
    short: 'S5 Drone · JIT direct',
    strategy: 'jit-direct',
    mode: 'drone',
    groundBackup: 'contingency',
    description: 'One drone sortie per delivery (split by payload), timed backward from the transfusion; ground contingency when infeasible.',
  },
  {
    id: 'S6',
    name: 'Drone · JIT milk-run',
    short: 'S6 Drone · JIT milk-run',
    strategy: 'jit-milkrun',
    mode: 'drone',
    groundBackup: 'contingency',
    description: 'Appointment-driven deliveries consolidated into multi-stop drone missions subject to payload, battery and cold-chain limits.',
  },
  {
    id: 'H1',
    name: 'Hybrid · Drone-first JIT milk-run with full ground fleet',
    short: 'H1 Hybrid milk-run',
    strategy: 'jit-milkrun',
    mode: 'drone',
    groundBackup: 'full',
    description: 'Drone milk-runs where feasible; deliveries the drones cannot serve go to ground milk-runs with the full van fleet.',
  },
];

export const SCENARIO_BY_ID: Record<string, ScenarioDef> = Object.fromEntries(SCENARIOS.map((s) => [s.id, s]));
export const CORE_SCENARIO_IDS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
