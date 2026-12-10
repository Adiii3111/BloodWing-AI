# Feature inventory: before and after the simplified interface

The redesign changed only the interface. The engine (`src/engine/`), the experiment worker and the
existing test suite were not rewritten. Every capability of the previous release (eleven sections, A–K)
is still reachable. This table records where each one now lives and how it was checked after the redesign.

Navigation now has three primary pages (**Overview**, **Simulation**, **Results**), plus a
**Research workspace** (`#/research/...`) and an **Advanced Settings** drawer (the sliders icon in the
top bar). Old URLs (`#/mission`, `#/lab`, `#/fleet`, …) redirect into the workspace.

| Capability | Before (section) | Now | Verified by |
|---|---|---|---|
| Discrete-event simulation engine | G Simulation Studio | Simulation → Run (animated); Research → Run details & event log | e2e run to completion; engine tests |
| Live map with moving vehicles | B Mission Control | Simulation → Run (map, clickable hospitals and vehicles, arrival pulses); Research → Live operations | e2e: map vehicle count = active missions from the model; inspector matches model state when paused |
| Fleet status, battery, deadlines, alerts | B Mission Control | Simulation → Run inspector (battery, trip stops, deadlines); Research → Live operations (full tables) | e2e inspector |
| Synthetic patient & appointment generation | C Patient Scheduling | Simulation → step 2 (demand slider with appointments/week from the generator); Research → Patients & appointments | `interface.test.ts` (demand scale changes appointments) |
| Patient categories, manual appointments, perturbations | C | Research → Patients & appointments | page renders |
| Unit-level FEFO inventory, conservation check | D Inventory | Results → Inventory section; Research → Inventory | inventory tests; conservation in fairness test |
| JIT backward scheduling, infeasibility reasons | E JIT Studio | Simulation → appointment inspector (must-arrive-by, delivery status); Research → Just-in-time scheduling | jit tests; page renders |
| Drone fleet, energy, charging, payload | F Fleet & Milk-Run | Simulation → step 2 (drone count); Advanced Settings (all drone parameters); Research → Fleet, routing & network | routing tests; `interface.test.ts` (fleet size changes results) |
| Milk-run CVRPTW (exact + heuristic) | F | Results → Milk-run efficiency; Research → Fleet, routing & network | routing tests |
| Ground transport and contingency | F / G | Strategies S1/S2 and contingency vans; Advanced Settings | simulation tests |
| Network digital twin and editor | F | Advanced Settings → Network (hospital count, editor link); Research → Fleet, routing & network | `interface.test.ts` (effective network) |
| Scenarios S1–S6 and H1 | H Research Lab | Four plain-language strategies in Simulation; all seven in Advanced Settings, the Results comparison selector and Research → Experiments | `interface.test.ts` (mapping) |
| Replications, common random numbers, CIs, paired comparison | H | Results (automatic paired comparison against S1, CI table); Research → Experiments | analysis tests; fairness test |
| One-factor sensitivity | H | Results → Sensitivity analysis; Research → Experiments | e2e chart rendered |
| Two-parameter heatmap, 2^k factorial, trade-off chart | H | Research → Experiments | analysis tests (`runGrid`, factorial) |
| Economics, emissions, break-even | I Economics | Results → Cost breakdown / Environmental analysis; Research → Cost & emissions | analysis tests |
| Assumption registry, parameter classes | J Methodology | Advanced Settings (classification badges, search); Research → Methodology & assumptions | page renders |
| Random seed and replication management | G / K | Advanced Settings → Reproducibility; Research → Experiments | e2e |
| Config import/export/reset | K Reports | Advanced Settings footer; Research → Reports & exports | e2e download |
| Data exports (CSV, JSON, Markdown, SVG charts) | all sections | Results → Raw data (CSV, JSON); Research → Reports & exports and chart SVG buttons | e2e downloads |
| Project framing, WSC foundation, scope | A Overview | Overview (plain language); Research → Project brief (full original page) | page renders |

## Behaviour changes, deliberately limited

- The Results page runs its own paired comparison (default 5 replications, seed from the
  configuration) and stores it in the shared experiment state. The Experiments and Cost &
  emissions views can then read the same result.
- A **hospital count** setting was added to the configuration. It uses the first N hospitals and
  keeps the hidden ones, so increasing the count restores them.
- Colours are theme variables. Exported SVG charts resolve them to concrete colours.
- The plain-language activity feed on the Run step leaves out technical retry notices; the full log is
  under Research → Run details & event log.
