# BloodWing AI

**Patient-Centric Just-in-Time Blood Delivery Using Drones and Milk-Run Optimization for Scheduled Transfusions**

BloodWing AI is an academic research platform. It studies whether drone-enabled, just-in-time (JIT) milk-run delivery can serve chronically transfused patients at tertiary hospitals. The goal is lower hospital inventory and wastage without losing scheduled-transfusion reliability. It combines four parts:
- a custom discrete-event simulation;
- a JIT backward scheduler;
- a capacitated vehicle-routing solver with time windows (CVRPTW) for drone and ground fleets;
- a replicated-experiment laboratory.

All of it runs as a static web app in the browser.

**Live site:** https://adiii3111.github.io/BloodWing-AI/

> **Research prototype. Synthetic data only.** BloodWing AI is not a clinical decision-support system and not an operational drone service. Hospital names and approximate public locations are used only to make the geography realistic. Patient counts, drone receiving points, the regional blood center and the drone base are hypothetical. No parameter has been validated against real operational data.

## Research team

- **Aditya Kadlabal Sripad**, researcher
- **Hiranmai**, researcher
- **Prof. Tugce Martagan**, proposed faculty collaborator, subject to her agreement

This project builds on Krithik Reddy Chilkuri, Aditya Kadlabal Sripad and Prof. Tugce Martagan, *"Simulation and Performance Evaluation of a Multi-Echelon Perishable Blood Supply Chain with Inter-Hospital Transshipment"*, Winter Simulation Conference 2026.

## Scope

| In scope | Out of scope |
|---|---|
| Tertiary hospitals | Emergency and trauma transfusion |
| Scheduled chronic transfusions (configurable categories: TDT, SCD, other) | Community hospitals |
| Red-blood-cell units | Unscheduled demand at study hospitals |
| One regional blood center | Platelets, plasma, other products |
| Ground versus drone transport | Clinical decision-making |
| JIT and milk-run delivery policies | Real patient data |

## Research questions

1. **RQ1.** How do JIT policies (direct and milk-run) compare with traditional replenishment in hospital inventory, wastage and fulfilment?
2. **RQ2.** Under which network, payload, battery and weather conditions do drone milk-runs outperform comparably consolidated ground delivery?
3. **RQ3.** How sensitive are lead time, on-time fulfilment and cost to cancellations, reschedules and quantity changes?
4. **RQ4.** At what fleet size, demand level and cost parameters does drone JIT break even with ground delivery?

The hypotheses are listed in the app (Overview) and are written to be tested, not claimed.

## Scenarios

| ID | Mode | Strategy |
|---|---|---|
| S1 | Ground | Traditional replenishment (base stock, daily review) |
| S2 | Ground | JIT direct |
| S3 | Ground | JIT milk-run |
| S4 | Drone (+ ground contingency) | Traditional replenishment |
| S5 | Drone (+ ground contingency) | JIT direct |
| S6 | Drone (+ ground contingency) | JIT milk-run |
| H1 | Drone-first + full ground fleet | JIT milk-run (hybrid) |

## Sections of the app

| Key | Section | What it does |
|---|---|---|
| A | Overview | Interactive architecture diagram, research questions, hypotheses, scope, team |
| B | Mission Control | Live map, fleet status with drone battery state, active missions, upcoming transfusions with deadline countdowns, operational alerts, KPIs read from the running model, inventory chart, event log |
| C | Patient Scheduling | Synthetic patient register, configurable categories, appointment calendar, interventions (cancel, reschedule, change quantity, add appointment) |
| D | Inventory | Unit lifecycle flow, status ledger, conservation check, stock by group, remaining shelf life, FEFO unit browser |
| E | JIT Studio | Backward schedule (Gantt) for drone and ground, feasibility checks with stated reasons, ground contingency, what the simulation actually did |
| F | Fleet & Milk-Run | CVRPTW sandbox comparing drone and ground on the same requests; network editor (digital twin); fleet and weather parameters |
| G | Simulation Studio | Seed, replication, horizon, warm-up, speed, pause, resume, reset, run to end; run KPIs; event log export |
| H | Research Lab | Scenario experiments with replications and common random numbers, 95% CIs, paired comparisons, sensitivity sweeps, two-parameter sensitivity heatmaps, wastage-vs-fulfilment trade-off, 2^k factorial designs, CSV export |
| I | Economics & Sustainability | Cost breakdown, operational CO₂e, unit economics, break-even, all recomputed without re-simulating |
| J | Methodology | Formulation, algorithms, assumption registry (109 parameters with classifications), KPI definitions (47), in-browser verification checks, limitations, references |
| K | Reports | Configuration import and export (JSON), experiment JSON and CSV, Markdown report, event-log, appointment and mission CSVs, print view |

Every section reads one shared configuration (saved in local storage), one live simulation and one experiment result, so the numbers agree everywhere.

## Architecture

```
src/
  engine/                 pure TypeScript, no UI dependencies (unit-tested)
    core/      rng.ts (named Mulberry32 streams), stats.ts (CIs, paired tests), geo.ts (zone avoidance)
    domain/    types, params (+ assumption registry), scenarios, Boston network
    routing/   travel.ts (drone/ground travel, weather), vrp.ts (exact + heuristic CVRPTW)
    sim/       demand.ts, inventory.ts (unit status machine), jit.ts, simulation.ts (DES)
    analysis/  record.ts, kpis.ts, economics.ts, experiment.ts
  workers/     experiment.worker.ts (experiments off the main thread)
  ui/          state store, components (Leaflet map, controls), pages A–K
tests/         vitest suites: core, inventory, routing, simulation, analysis
docs/          METHODOLOGY.md
```

- **Stack:** TypeScript, React 18, Vite, Leaflet with free CARTO/OSM raster tiles (no API key; a schematic fallback is used if tiles fail), Recharts, Web Workers and local storage.
- **Hosting:** fully static. There is no backend, no paid API and no credentials.

## Methodology in brief

See [docs/METHODOLOGY.md](docs/METHODOLOGY.md) and section J of the app for details.

- **JIT backward scheduling.** Required receipt = transfusion − hospital preparation. Deadline = receipt − receiving − safety buffer. Latest dispatch = deadline − planned travel. Loading and center preparation are scheduled backward from there. An impossible deadline is flagged, dispatched as soon as possible and counted as late. It is never reported as on time.
- **Routing.**
  - *Exact:* route enumeration with pruning, then set-partition dynamic programming (DP), up to 7 stops and 250k route evaluations.
  - *Heuristic:* Clarke–Wright savings plus 2-opt, relocate and swap, labelled as not proven optimal.
  - *Constraints:* payload, battery with reserve and return to base, charging time, cold-chain hold, operating hours, time windows, restricted corridors (visibility graph around zones) and drone receiving points.
  - *Fair baseline:* ground consolidation solves the same requests with the same method.
- **Inventory.** Every unit is a record with an enforced status machine, first-expiring-first-out (FEFO) allocation, ABO/RhD compatibility, abstract antigen profiles, maximum age at transfusion and a continuous conservation check.
- **Simulation.** Event-driven with a binary-heap event list. Named random streams per (seed, replication), so every scenario sees the same demand, supply, perturbations and weather (common random numbers). Warm-up deletion and exact time-weighted inventory integrals.
- **Statistics.** t-based 95% confidence intervals, paired differences across replications, 2^k factorial main effects and two-way interactions.

## Running locally

```bash
npm ci
npm run dev          # http://localhost:5173
npm test             # vitest: invariants and extreme cases
npm run lint
npm run typecheck
npm run build        # static site in dist/
```

## Testing

The suite in `tests/` (67 tests) covers:
- inventory conservation, no double allocation, no use of expired units, FEFO, compatibility, profiles and maximum age;
- JIT times, payload, battery, return to base, cold chain, airspace, receiving points and operating hours;
- feasibility and capacity of milk-run routes, fleet limits, the exact solution never worse than the heuristic, and seed reproducibility;
- common random numbers, cancellation release, and the cost, emissions and KPI arithmetic;
- t-quantiles, paired comparisons, factorial effects and two-parameter grids;
- extreme cases: zero blood, zero drones, zero drones with no contingency, four times demand, insufficient payload, insufficient battery, severe weather every day, infeasible deadlines, all appointments cancelled, all hospitals at the same moment, and manual interventions.

## Deployment

GitHub Pages serves the `gh-pages` branch. `.github/workflows/deploy.yml` runs lint, typecheck, tests and the build on every push to `main`, then publishes `dist/` to `gh-pages` as a normal commit (history is kept). The build uses relative asset paths and hash routing, so it works under `/BloodWing-AI/`.

## Recoverability

The previous prototype is preserved on the `backup/legacy-prototype` branch, and its published site on `backup/legacy-gh-pages`. No history was rewritten.

## Limitations

- The ground network is great-circle distance × circuity, not road geometry.
- Airspace is shown as illustrative circles.
- Weather is a perfect forecast.
- Compatibility is an abstraction.
- There is one center and no transshipment.
- Costs leave out regulatory, insurance and infrastructure items.
- Emissions are operational only.
- Warm-up length is chosen manually.

All monetary, emission, drone-performance and clinical-timing parameters are preliminary placeholders that need literature review and faculty input. The full list is in section J and in `docs/METHODOLOGY.md`.
