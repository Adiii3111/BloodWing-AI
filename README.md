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
- **Hiranmai Devarasetty**, researcher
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

## How the app is organised

*Simple on the outside, powerful on the inside.* There are three primary pages, an Advanced Settings drawer and a research workspace. All of them share one configuration, one live simulation and one experiment result.

| Page | What it does |
|---|---|
| **Overview** (`#/overview`) | The problem, the proposed approach and an interactive milk-run illustration, with one call to action. |
| **Simulation** (`#/simulation`) | Three guided steps: choose one of four plain-language strategies, set four essential parameters (hospitals, scheduled demand, drones or vans, duration), then run. The run shows the live map with vehicles and arrivals driven by simulation events, upcoming transfusions, a progress clock, pause/resume/reset/speed, four indicators and click-to-inspect panels for hospitals, vehicles and appointments. |
| **Results** (`#/results`) | Paired comparison against traditional ground delivery (S1) on identical inputs (common random numbers). It reports five headline outcomes (lead time, fulfilment, wastage, total cost, operational CO₂e) with differences, confidence intervals and plain-English interpretation. Ten expandable sections cover inventory, transportation, waiting time, fleet utilisation, milk-run efficiency, cost breakdown, emissions, statistics, sensitivity and raw data with CSV/JSON export. |
| **Advanced Settings** (sliders icon) | All seven scenarios, random seed and replication, hospital count and network-editor link, blood-compatibility rule, and all 109 model parameters with search and source classification. Also configuration import, export and reset. |
| **Research workspace** (`#/research/…`) | Every detailed view from the previous release: Experiments (S1–S6 + H1, replications, CIs, sensitivity, heatmaps, factorial designs, trade-off), Live operations, Run details & event log, Patients & appointments, Inventory, Just-in-time scheduling, Fleet, routing & network (CVRPTW sandbox, network editor), Cost & emissions (break-even), Methodology & assumptions, Reports & exports, and the original Project brief. |

Light theme by default, with an optional dark mode. Old section URLs (`#/mission`, `#/lab`, …) redirect into the workspace. `docs/FEATURE_INVENTORY.md` maps every earlier capability to its new location.

The configuration is saved in local storage, so the numbers agree everywhere and persist between visits.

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
  ui/          state store, theme, plain-language layer (simple.ts), components (Leaflet map, Advanced Settings), pages (Home, Simulate, Results + workspace views)
tests/         vitest suites: core, inventory, routing, simulation, analysis, interface
docs/          METHODOLOGY.md, FEATURE_INVENTORY.md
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

The suite in `tests/` (76 tests) covers:
- inventory conservation, no double allocation, no use of expired units, FEFO, compatibility, profiles and maximum age;
- JIT times, payload, battery, return to base, cold chain, airspace, receiving points and operating hours;
- feasibility and capacity of milk-run routes, fleet limits, the exact solution never worse than the heuristic, and seed reproducibility;
- common random numbers, cancellation release, and the cost, emissions and KPI arithmetic;
- t-quantiles, paired comparisons, factorial effects and two-parameter grids;
- interface guarantees: hospital-count filtering, configuration merging, parameter changes reaching results, identical inputs for baseline and strategy, and plain-language mappings matching real scenarios and KPIs;
- extreme cases: zero blood, zero drones, zero drones with no contingency, four times demand, insufficient payload, insufficient battery, severe weather every day, infeasible deadlines, all appointments cancelled, all hospitals at the same moment, and manual interventions.

## Deployment

GitHub Pages serves the `gh-pages` branch. `.github/workflows/deploy.yml` runs lint, typecheck, tests and the build on every push to `main`, then publishes `dist/` to `gh-pages` as a normal commit (history is kept). The build uses relative asset paths and hash routing, so it works under `/BloodWing-AI/`.

## Recoverability

The original prototype is preserved on the `backup/legacy-prototype` branch, and its published site on `backup/legacy-gh-pages`. The mission-control interface that preceded the simplified design is preserved on `backup/mission-control-v2`. No history was rewritten.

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
