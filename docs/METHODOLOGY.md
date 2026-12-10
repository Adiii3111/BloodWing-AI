# BloodWing AI — Methodology, assumptions and limitations

This document is a companion to section J (Methodology) of the app. The authoritative parameter registry, with current values, classifications and source notes, is `src/engine/domain/params.ts` (`PARAM_DEFS`). It is rendered and exportable as CSV in the app.

## 1. System and time

- **Facilities.** One regional blood center (hypothetical site), one drone base co-located with it (hypothetical), and six Boston tertiary hospitals at approximate public coordinates. Synthetic patient counts are attached to each hospital. The network is editable in section F.
- **Time.** Continuous, in minutes. t = 0 is Monday 00:00 of week 1. Default horizon 35 days, warm-up 7 days.
- **Units.** Red-blood-cell units only. Each unit has a blood group (ABO/RhD), an abstract antigen profile (STD, P1, P2, P3), a production time and an expiry (shelf life 42 days).

## 2. Supply and background demand

- Daily receipts at the center are Poisson-distributed. Age at receipt is uniform within configured bounds.
- Background demand from customers outside the study scope consumes FEFO units at the center ("issued-other").
- Hospitals may return unused units; the center accepts each return with a configurable probability and otherwise discards it.

## 3. Synthetic patients and appointments

- Each hospital has `scheduledPatients × demandScale` synthetic patients.
- Each patient is assigned a category (shares normalised), blood group, profile requirement (with category-specific probability), interval and typical units.
- Appointment cycles are counted in **clinic days**: interval in clinic days = round(interval days × clinic days per week / 7). This spreads load evenly over the clinic week. The time of day is drawn from 30-minute slots, with weights controlled by a morning-concentration parameter.
- Perturbations are revealed at random notice times:
  - cancellation (with a late-cancellation share);
  - reschedule (−2 to +3 clinic days);
  - quantity change (±1 unit).

  Every random variate is drawn for every appointment, so random streams stay aligned when probabilities change.

## 4. JIT backward scheduling

```
R  = T − hospital preparation                (required receipt)
L  = R − receiving − safety buffer           (delivery deadline)
E  = L − maximum early arrival               (window opening)
D  = L − planned travel(mode, L)             (latest dispatch; travel × planning factor)
Lₗ = D − loading,  Lₚ = Lₗ − center preparation
```

- Units are reserved at confirmation (T − confirmation lead), using FEFO among units that meet four conditions:
  - compatible (identical, or compatible if the rule allows);
  - carrying the required profile;
  - produced after T − max age;
  - valid until T + minimum remaining time.

  If no stock is available, reservation is retried.
- If Lₚ has already passed, the delivery is marked late and dispatched as soon as possible. Its arrival counts as late, and any patient wait counts against on-time fulfilment. Waits beyond the maximum make the appointment unfulfilled.
- The infeasibility reason is always recorded. The reasons are:
  - no compatible stock;
  - no vehicle;
  - payload;
  - energy;
  - weather;
  - cold chain;
  - deadline;
  - airspace;
  - receiving point;
  - operating hours;
  - time window.

## 5. Strategies

- **Replenishment (S1, S4).**
  - Base stock per hospital and stock key = ⌈Poisson quantile at the service level of appointments over the cover period × mean units per appointment⌉.
  - Daily review orders up to target, with freshness-aware selection (units must satisfy the strictest maximum age of the hospital's patients for that key).
  - A shortage at preparation time triggers an expedited delivery. Expedited deliveries count as late by construction.
- **JIT direct (S2, S5).** One delivery per appointment, routed as single-stop trips.
- **JIT milk-run (S3, S6, H1).**
  - At each planning epoch (default 30 min), deliveries whose latest dispatch falls within the look-ahead (180 min) are consolidated by the CVRPTW solver. Stops for the same hospital are merged.
  - Deliveries that cannot wait for the next epoch are must-go.
  - With work-ahead enabled, idle vehicles may start upcoming routes early. Arrivals still respect the early-arrival limit.
- **Contingency.** In drone scenarios, deliveries infeasible by drone are flagged `forceGround` and served by the ground contingency fleet (S4–S6) or the full ground fleet (H1).

## 6. Travel, energy and weather

- **Drone.**
  - Corridor = shortest path avoiding active restricted zones (visibility graph over zone polygons, each inflated by 2%).
  - Leg energy = (e₀ + e₁·payload kg)·km·weather factor + take-off/landing energy.
  - Mission energy includes the empty return. Feasible only if energy ≤ battery·(1 − reserve).
  - Charging time = energy / charger power.
  - Flights only within operating hours and outside severe-weather episodes. Marginal days slow drones and raise energy use.
- **Ground.**
  - Distance = great-circle × circuity.
  - Speed = free-flow speed with weekday peak trapezoids (07:00–09:30 and 16:00–18:30) scaled by traffic severity.
  - Realised time = planned time × lognormal noise, plus random incident delays.
- **Cold chain.** The time from loading to the last drop must not exceed the mode-specific hold time.

## 7. Routing algorithms

- **Objective.** Total km + 0.25 km per mission. Penalties: 10⁶ per unit for an unserved must-go stop; singleton route cost for an unserved optional stop.
- **Exact method.**
  - DFS enumeration of feasible routes, pruned on prefixes by capacity, energy and time windows.
  - Each route is timed just-in-time by binary search on the latest feasible departure.
  - Set-partition DP over stop subsets with at most K routes.
  - Applies up to 7 stops and 250,000 evaluations; beyond that it falls back to the heuristic.
- **Heuristic.** Clarke–Wright savings, then local search (2-opt, relocate, swap) accepting only feasible improving moves. Reported as "optimality not established".
- **Vehicle assignment.** By availability time. Excess routes are recorded as "no vehicle".

## 8. KPIs

There are 47 KPIs in five groups: Operational, Inventory, Transportation, Economic and Environmental. Each has a numerator, denominator, unit, direction and definition (`src/engine/analysis/kpis.ts`, section J). All are computed over the measurement window after warm-up, from a serialisable `RunRecord`. Economic KPIs can therefore be recomputed without re-simulating.

## 9. Economics and emissions

- **Costs.**
  - Ownership: straight-line depreciation of drones, chargers and vans over the window.
  - Energy: grid kWh including charging efficiency, plus diesel.
  - Maintenance: per drone flight hour and per van km.
  - Labour: remote operators over operating hours for drones; drivers' paid time plus overhead per trip.
  - Packaging per shipment.
  - Holding per unit-day at the center and at hospitals.
  - Wastage: expired and discarded units × unit cost.
- **Emissions.** Operational only: diesel kg CO₂e per litre and grid kg CO₂e per kWh. Manufacturing and life-cycle emissions are excluded.
- **Break-even.** Bisection on the difference in mean total cost between two scenarios, varying one economic parameter with the simulated activity held fixed.

## 10. Experiments and statistics

- Replication r of every scenario uses the same named random streams (common random numbers).
- 95% CI = x̄ ± t(0.975, n−1)·s/√n. The t quantile uses a Cornish–Fisher expansion, checked against tables.
- Paired comparison: CI on the mean within-replication difference. Significant if the CI excludes 0 (no multiplicity correction).
- Sensitivity: one-factor sweeps with common random numbers.
- 2^k factorial (k ≤ 4): main effects with replication-level CIs, plus two-way interactions.

## 11. Assumption classifications

| Class | Meaning |
|---|---|
| Literature-derived | Informed by published literature; the specific reference still has to be confirmed |
| User-defined | Experimental design choice |
| Synthetic | Chosen to generate plausible test data; not an empirical estimate |
| Preliminary | Modelling assumption awaiting literature review or faculty input |
| Validated | Validated against data. **No parameter currently has this class.** |

## 12. Parameters that most need literature review or faculty input

- **Drone:**
  - payload;
  - energy coefficients e₀, e₁ and take-off/landing energy;
  - reserve;
  - charger power;
  - cold-chain hold time;
  - failure probability and repair time;
  - operator-to-drone ratio.
- **Clinical timing:** hospital receiving and verification time, pre-transfusion preparation, safety buffer and maximum acceptable patient wait.
- **Patient categories:**
  - intervals and units per transfusion for TDT, SCD and other;
  - probability of needing antigen-matched units;
  - maximum unit age at transfusion.
- **Supply:** daily receipts, age at receipt, share of profile-tagged units, background demand and return acceptance.
- **Economic and emission factors:** all of them.

## 13. Limitations

- No validation against real data. Results are illustrative of model behaviour, not empirical findings.
- Simplified geography: no road network, illustrative airspace, approximate hospital coordinates and hypothetical center and base sites.
- Weather is a perfect forecast. There is no wind field and no temperature effect on batteries.
- Compatibility is an abstraction, not a full extended-phenotype model.
- There is one center, no transshipment and no emergency demand.
- Warm-up is set manually (Welch's method is a planned extension).
- In the baseline configuration, a share of unfulfilled JIT appointments is caused by the scarcity of profile-matched units. This is a consequence of the synthetic supply-share assumption and should be reviewed.

## 14. Planned extensions

- Formal warm-up detection.
- Road-network travel times from open data.
- Multi-center networks and inter-hospital transshipment (linking to the WSC 2026 model).
- Stochastic weather forecasts.
- An optimisation-based fleet-sizing study.
- Variance-reduction diagnostics.

## References (verify before citing; no DOIs given deliberately)

- Chilkuri, Kadlabal Sripad and Martagan. Simulation and Performance Evaluation of a Multi-Echelon Perishable Blood Supply Chain with Inter-Hospital Transshipment. Winter Simulation Conference, 2026.
- Clarke and Wright. Scheduling of Vehicles from a Central Depot to a Number of Delivery Points. Operations Research, 1964.
- Solomon. Algorithms for the Vehicle Routing and Scheduling Problems with Time Window Constraints. Operations Research, 1987.
- Savelsbergh. The Vehicle Routing Problem with Time Windows: Minimizing Route Duration. ORSA Journal on Computing, 1992.
- Dorling, Heinrichs, Messier and Magierowski. Vehicle Routing Problems for Drone Delivery. IEEE Transactions on Systems, Man, and Cybernetics: Systems, 2017.
- Nahmias. Perishable Inventory Theory: A Review. Operations Research, 1982.
- Beliën and Forcé. Supply Chain Management of Blood Products: A Literature Review. European Journal of Operational Research, 2012.
- Law. Simulation Modeling and Analysis. McGraw-Hill.
