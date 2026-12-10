// Results: did the selected strategy beat traditional ground delivery on identical inputs?
// Every number comes from paired replications of the simulation (common random numbers).

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore, type Config } from '../state/store';
import { runInWorker, type RunningJob } from '../state/worker';
import { compareToBaseline, summarizeByScenario, MODEL_VERSION, type ExperimentResult, type ExperimentSpec, type SensitivityPoint } from '../../engine/analysis/experiment';
import { KPI_BY_KEY, KPI_DEFS } from '../../engine/analysis/kpis';
import { PARAM_DEF_BY_KEY, getParam } from '../../engine/domain/params';
import { SCENARIOS, SCENARIO_BY_ID } from '../../engine/domain/scenarios';
import type { PairedComparison, Summary } from '../../engine/core/stats';
import { OUTCOMES, BASELINE_ID, SIMPLE_STRATEGIES, strategyTitle, type Outcome } from '../simple';
import { fmt } from '../format';
import { downloadCsv, downloadJson } from '../download';

const sameInputs = (spec: ExperimentSpec, c: Config) => spec.seed === c.seed && JSON.stringify(spec.params) === JSON.stringify(c.params) && JSON.stringify(spec.network) === JSON.stringify(c.network);

type Verdict = 'better' | 'worse' | 'same' | 'na';

function judge(o: { better: 'lower' | 'higher' | 'neutral' }, pc: PairedComparison | undefined): Verdict {
  if (!pc || !Number.isFinite(pc.mean)) return 'na';
  if (!pc.significant || o.better === 'neutral') return 'same';
  return (o.better === 'lower') === pc.mean < 0 ? 'better' : 'worse';
}

function fmtValue(key: string, v: number | undefined, digits?: number): string {
  const d = KPI_BY_KEY[key];
  if (v === undefined || !Number.isFinite(v)) return '—';
  if (d?.unit === 'USD') return `$${fmt(v, digits ?? 0)}`;
  return fmt(v, digits ?? d?.digits ?? 1);
}

function deltaText(key: string, pc: PairedComparison | undefined, rate: boolean): string {
  if (!pc || !Number.isFinite(pc.mean)) return '—';
  const sign = pc.mean > 0 ? '+' : pc.mean < 0 ? '−' : '±';
  const abs = Math.abs(pc.mean);
  if (rate) return `${sign}${fmt(abs, KPI_BY_KEY[key]?.digits ?? 1)} pp`;
  if (Number.isFinite(pc.pctChange) && Math.abs(pc.baselineMean) > 1e-9) return `${sign}${fmt(Math.abs(pc.pctChange), Math.abs(pc.pctChange) < 10 ? 1 : 0)}%`;
  return `${sign}${fmtValue(key, abs)}`;
}

function interpretation(o: Outcome, v: Verdict, pc: PairedComparison | undefined): string {
  if (v === 'na') return 'Not available for this comparison (for example, no deliveries were measured).';
  const lo = fmtValue(o.key, pc?.lo, o.digits);
  const hi = fmtValue(o.key, pc?.hi, o.digits);
  if (v === 'same')
    return pc && Number.isFinite(pc.halfWidth)
      ? `No clear difference. The 95% confidence interval for the paired difference (${lo} to ${hi}) includes zero, so it could be chance.`
      : 'No clear difference can be established with this number of replications.';
  const dir = pc!.mean < 0 ? 'lower' : 'higher';
  const good = v === 'better';
  const what: Record<string, string> = {
    leadTimeMean: good ? 'Blood spends less time between loading and arrival.' : 'Blood spends more time between loading and arrival.',
    fulfilmentRate: good ? 'More scheduled transfusions took place.' : 'Fewer scheduled transfusions took place.',
    wastageRate: good ? 'A smaller share of units expired or was discarded.' : 'A larger share of units expired or was discarded.',
    costTotal: good ? 'The system cost less under the current, preliminary cost assumptions.' : 'The system cost more under the current, preliminary cost assumptions.',
    co2Total: good ? 'Operational emissions were lower.' : 'Operational emissions were higher.',
  };
  return `${dir === 'lower' ? 'Lower' : 'Higher'} than the baseline, which is ${good ? 'better' : 'worse'}. ${what[o.key] ?? ''} 95% CI of the difference: ${lo} to ${hi}.`;
}

function OutcomeRow({ o, base, treat, pc, name }: { o: Outcome; base?: Summary; treat?: Summary; pc?: PairedComparison; name: string }) {
  const v = judge(o, pc);
  const max = Math.max(Math.abs(base?.mean ?? 0), Math.abs(treat?.mean ?? 0), 1e-9);
  const bar = (label: string, s: Summary | undefined, color: string, title = label) => (
    <div className="o-bar">
      <span className="lab" title={title}>
        {label}
      </span>
      <div className="track">
        <div className="fill" style={{ width: `${Number.isFinite(s?.mean) ? (100 * Math.abs(s!.mean)) / max : 0}%`, background: color }} />
      </div>
      <span className="v">{fmtValue(o.key, s?.mean, o.digits)}</span>
    </div>
  );
  return (
    <div className="outcome">
      <div>
        <h3>{o.title}</h3>
        <div className="o-unit">{o.unit}</div>
      </div>
      <div className="o-bars">
        {bar('Baseline', base, 'var(--line-2)', 'Traditional ground delivery')}
        {bar('Selected', treat, v === 'worse' ? 'var(--crimson)' : v === 'better' ? 'var(--green)' : 'var(--dim)', name)}
      </div>
      <div>
        <div className={`o-delta ${v === 'na' ? 'same' : v}`}>
          {deltaText(o.key, pc, o.rate)} {v === 'better' ? '· better' : v === 'worse' ? '· worse' : v === 'same' ? '· no clear difference' : ''}
        </div>
        <div className="o-text">{interpretation(o, v, pc)}</div>
      </div>
    </div>
  );
}

function KpiCompare({ keys, base, treat, pcs, name }: { keys: string[]; base?: Record<string, Summary>; treat?: Record<string, Summary>; pcs?: Record<string, PairedComparison>; name: string }) {
  return (
    <div className="table-wrap" style={{ maxHeight: 'none' }}>
      <table className="t">
        <thead>
          <tr>
            <th>Measure</th>
            <th className="num">Baseline</th>
            <th className="num">{name}</th>
            <th className="num">Difference</th>
            <th>Unit</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const d = KPI_BY_KEY[k];
            const pc = pcs?.[k];
            const v = judge(d, pc);
            return (
              <tr key={k}>
                <td title={d.definition}>{d.label}</td>
                <td className="num">{fmtValue(k, base?.[k]?.mean)}</td>
                <td className="num">{fmtValue(k, treat?.[k]?.mean)}</td>
                <td className={`num ${v === 'better' ? 'green' : v === 'worse' ? 'crimson' : 'muted'}`} title={pc && Number.isFinite(pc.halfWidth) ? `95% CI ${fmtValue(k, pc.lo)} to ${fmtValue(k, pc.hi)}` : undefined}>
                  {pc && Number.isFinite(pc.mean) ? `${pc.mean > 0 ? '+' : pc.mean < 0 ? '−' : ''}${fmtValue(k, Math.abs(pc.mean))}` : '—'}
                </td>
                <td className="small muted">{d.unit}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <details className="disclosure">
      <summary>
        {title} {sub && <span className="sum-sub">{sub}</span>}
      </summary>
      <div className="disc-body">{children}</div>
    </details>
  );
}

const SENS_PARAMS = ['drone.fleetSize', 'demand.demandScale', 'jit.safetyBufferMin', 'drone.batteryWh', 'drone.payloadKg', 'ground.fleetSize', 'demand.cancelProb'];

function Sensitivity({ compareId }: { compareId: string }) {
  const { config } = useStore();
  const [key, setKey] = useState(SENS_PARAMS[0]);
  const [kpi, setKpi] = useState(OUTCOMES[1].key);
  const [res, setRes] = useState<{ key: string; points: SensitivityPoint[] } | null>(null);
  const [prog, setProg] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const job = useRef<RunningJob<SensitivityPoint[]> | null>(null);
  useEffect(() => () => job.current?.cancel(), []);
  const def = PARAM_DEF_BY_KEY[key];
  const values = useMemo(() => {
    const cur = getParam(config.params, key);
    const span = Math.max(def.step, (def.max - def.min) / 6);
    const raw = [-2, -1, 0, 1, 2].map((i) => cur + i * span);
    return [...new Set(raw.map((v) => Math.round(Math.max(def.min, Math.min(def.max, v)) / def.step) * def.step).map((v) => Number(v.toFixed(4))))].sort((a, b) => a - b);
  }, [config.params, key, def]);
  const run = () => {
    setErr(null);
    setProg(0);
    job.current = runInWorker<SensitivityPoint[]>(
      { kind: 'sensitivity', spec: { name: 'Results sensitivity', params: config.params, network: config.network, scenarioIds: [BASELINE_ID, compareId], replications: 3, seed: config.seed }, paramKey: key, values },
      (d, t) => setProg(d / t),
    );
    job.current.promise
      .then((points) => setRes({ key, points }))
      .catch((e: Error) => e.message !== 'Cancelled' && setErr(e.message))
      .finally(() => setProg(null));
  };
  const data = res
    ? [...new Set(res.points.map((p) => p.value))].map((value) => {
        const row: Record<string, number> = { value };
        for (const p of res.points.filter((x) => x.value === value)) row[p.scenarioId] = p.summary[kpi]?.mean;
        return row;
      })
    : [];
  return (
    <div className="stack" style={{ gap: 12 }}>
      <p className="small muted" style={{ margin: 0 }}>
        How does the comparison change if one assumption changes? Each point is the mean of 3 paired replications. For two-parameter heatmaps and factorial designs, use the{' '}
        <a href="#/research/lab">Experiments workspace</a>.
      </p>
      <div className="row">
        <select className="input" style={{ width: 240 }} value={key} onChange={(e) => setKey(e.target.value)} aria-label="Assumption to vary">
          {SENS_PARAMS.map((k) => (
            <option key={k} value={k}>
              {PARAM_DEF_BY_KEY[k].label} ({PARAM_DEF_BY_KEY[k].unit})
            </option>
          ))}
        </select>
        <select className="input" style={{ width: 240 }} value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="Outcome">
          {OUTCOMES.map((o) => (
            <option key={o.key} value={o.key}>
              {o.title}
            </option>
          ))}
        </select>
        <button className="btn" onClick={run} disabled={prog !== null}>
          {prog !== null ? `Running… ${Math.round(prog * 100)}%` : `Test ${values.length} values`}
        </button>
      </div>
      <div className="tiny dim">Values: {values.join(', ')}</div>
      {err && <div className="small crimson">{err}</div>}
      {res && (
        <div style={{ height: 260 }}>
          <ResponsiveContainer>
            <LineChart data={data} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="value" type="number" domain={['dataMin', 'dataMax']} label={{ value: PARAM_DEF_BY_KEY[res.key].label, position: 'insideBottom', offset: -2 }} height={40} />
              <YAxis width={60} />
              <Tooltip formatter={(v: number) => fmt(v, KPI_BY_KEY[kpi]?.digits ?? 1)} />
              <Legend />
              <Line dataKey={BASELINE_ID} name="Baseline" stroke="var(--dim)" strokeWidth={2} isAnimationActive={false} />
              <Line dataKey={compareId} name={strategyTitle(compareId)} stroke="var(--crimson)" strokeWidth={2} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export function Results() {
  const { config, experiment, setExperiment } = useStore();
  const [compareId, setCompareId] = useState(config.scenarioId === BASELINE_ID ? 'S6' : config.scenarioId);
  const [reps, setReps] = useState(5);
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const job = useRef<RunningJob<ExperimentResult> | null>(null);

  const usable = !!experiment && sameInputs(experiment.spec, config) && experiment.spec.scenarioIds.includes(BASELINE_ID) && experiment.spec.scenarioIds.includes(compareId);

  const run = (n = reps) => {
    job.current?.cancel();
    setErr(null);
    setProg({ done: 0, total: 1 });
    job.current = runInWorker<ExperimentResult>(
      { kind: 'experiment', spec: { name: `Baseline vs ${compareId}`, params: config.params, network: config.network, scenarioIds: [BASELINE_ID, compareId], replications: n, seed: config.seed } },
      (done, total) => setProg({ done, total }),
    );
    job.current.promise
      .then((r) => setExperiment(r))
      .catch((e: Error) => e.message !== 'Cancelled' && setErr(e.message))
      .finally(() => setProg(null));
  };

  // Run the comparison automatically when no matching result exists.
  useEffect(() => {
    if (!usable && !prog && !err) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, compareId, config]);
  useEffect(() => () => job.current?.cancel(), []);

  const data = useMemo(() => {
    if (!usable || !experiment) return null;
    const results = experiment.results.filter((r) => r.scenarioId === BASELINE_ID || r.scenarioId === compareId);
    const sums = summarizeByScenario(results);
    const pcs = compareToBaseline(results, BASELINE_ID)[compareId];
    return { results, base: sums[BASELINE_ID], treat: sums[compareId], pcs, n: results.filter((r) => r.scenarioId === compareId).length };
  }, [usable, experiment, compareId]);

  const name = strategyTitle(compareId);
  const verdicts = data ? OUTCOMES.map((o) => judge(o, data.pcs?.[o.key])) : [];
  const nb = verdicts.filter((v) => v === 'better').length;
  const nw = verdicts.filter((v) => v === 'worse').length;
  const sc = SCENARIO_BY_ID[compareId];
  const p = config.params;
  const options = [...SIMPLE_STRATEGIES.filter((s) => s.id !== BASELINE_ID).map((s) => ({ id: s.id, label: s.title })), ...SCENARIOS.filter((s) => !SIMPLE_STRATEGIES.some((x) => x.id === s.id)).map((s) => ({ id: s.id, label: `${s.id} · ${s.name}` }))];

  return (
    <main className="page">
      <div className="eyebrow">Results</div>
      <div className="row" style={{ alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
        <h1 className="page-title" style={{ fontSize: 22, fontWeight: 550 }}>
          Did the proposed strategy beat conventional delivery?
        </h1>
        <label className="field" style={{ width: 300 }}>
          <span>Compare traditional ground delivery with</span>
          <select className="input" value={compareId} onChange={(e) => setCompareId(e.target.value)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {prog && (
        <div className="mt" style={{ maxWidth: 520 }}>
          <div className="small muted mb">
            Running {reps} paired replications of both strategies on identical inputs… {prog.done}/{prog.total}
          </div>
          <div className="progress">
            <div style={{ width: `${(100 * prog.done) / Math.max(1, prog.total)}%` }} />
          </div>
        </div>
      )}
      {err && (
        <div className="notice mt">
          <strong>The comparison could not be completed.</strong> {err}{' '}
          <button className="btn sm" onClick={() => run()}>
            Try again
          </button>
        </div>
      )}

      {data && (
        <>
          <p className="verdict" style={{ marginTop: 26 }}>
            {nb + nw === 0 ? (
              <>Compared with traditional ground delivery, {name.toLowerCase()} showed no clear difference on any of the five headline outcomes.</>
            ) : (
              <>
                Compared with traditional ground delivery, {name.toLowerCase()} performed <span style={{ color: 'var(--green)' }}>better on {nb === 0 ? 'none' : nb}</span>, <span style={{ color: 'var(--crimson)' }}>worse on {nw === 0 ? 'none' : nw}</span>
                {verdicts.length - nb - nw > 0 ? `, and showed no clear difference on ${verdicts.length - nb - nw}` : ''} of the five outcomes.
              </>
            )}
          </p>
          <p className="small muted" style={{ maxWidth: 820, marginTop: 10 }}>
            Based on {data.n} paired replications per strategy (seed {config.seed}). Both strategies saw exactly the same patients, appointments, blood supply, weather and travel conditions. Only the transport mode and delivery strategy differ. “Better” or “worse” is shown only when the 95% confidence interval of the paired difference excludes zero.
          </p>

          <div className="outcomes">
            {OUTCOMES.map((o) => (
              <OutcomeRow key={o.key} o={o} base={data.base?.[o.key]} treat={data.treat?.[o.key]} pc={data.pcs?.[o.key]} name={name} />
            ))}
          </div>

          <div className="row mt" style={{ justifyContent: 'space-between' }}>
            <div className="small muted">
              Baseline: {p.ground.fleetSize} van(s), hospital stock replenished daily. Selected: {sc.mode === 'drone' ? `${p.drone.fleetSize} drone(s) with ${p.ground.contingencyFleet} standby van(s)` : `${p.ground.fleetSize} van(s)`}, {sc.strategy === 'replenishment' ? 'daily replenishment' : sc.strategy === 'jit-direct' ? 'one just-in-time delivery per appointment' : 'just-in-time deliveries combined into milk runs'}.
            </div>
            <div className="row tight">
              <span className="small muted">Replications</span>
              <select className="input" style={{ width: 80, height: 32 }} value={reps} onChange={(e) => setReps(Number(e.target.value))} aria-label="Replications">
                {[3, 5, 10, 20, 30].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <button className="btn sm" onClick={() => run()} disabled={!!prog}>
                Re-run
              </button>
            </div>
          </div>

          <section className="sections">
            <h2>Look deeper</h2>
            <p className="small muted" style={{ marginBottom: 12 }}>
              Hover a measure for its exact definition. Differences are selected minus baseline.
            </p>
            <Section title="Inventory" sub="stock levels, expiry, holding time">
              <KpiCompare keys={['hospitalInvAvg', 'centerInvAvg', 'hospitalDwellMean', 'turnover', 'expiredUnits', 'expiredHospital', 'wastageRate', 'unusedReserved', 'returnedUnits']} base={data.base} treat={data.treat} pcs={data.pcs} name={name} />
              <p className="tiny dim mt">Hospital inventory here is only the stock held for the scheduled-transfusion programme. Hospitals would still keep their own safety and emergency stock, which is outside the model. <a href="#/research/inventory">Unit-level inventory view</a></p>
            </Section>
            <Section title="Transportation" sub="trips, distance, punctuality">
              <KpiCompare keys={['missions', 'km', 'emptyReturnKm', 'onTimeDeliveryRate', 'leadTimeP50', 'leadTimeP90', 'missionCompletion', 'contingencyShare']} base={data.base} treat={data.treat} pcs={data.pcs} name={name} />
            </Section>
            <Section title="Patient waiting time" sub="delivery-related delays">
              <KpiCompare keys={['fulfilmentRate', 'onTimeFulfilmentRate', 'unfulfilled', 'waitMean', 'waitP95']} base={data.base} treat={data.treat} pcs={data.pcs} name={name} />
              <p className="tiny dim mt">The model has no other source of patient delay, so waits reflect late or missing blood only.</p>
            </Section>
            <Section title="Fleet utilisation" sub="busy time, payload, battery">
              <KpiCompare keys={['fleetUtil', 'payloadUtil', 'batteryUtil', 'chargeHours']} base={data.base} treat={data.treat} pcs={data.pcs} name={name} />
            </Section>
            <Section title="Milk-run efficiency" sub="consolidation of stops">
              <KpiCompare keys={['stopsPerMission', 'consolidationSavings', 'km', 'missions']} base={data.base} treat={data.treat} pcs={data.pcs} name={name} />
              <p className="tiny dim mt">Consolidation savings compare actual distance with serving every stop by its own round trip. Route plans are optimised exactly for small problems and by a labelled heuristic otherwise; see <a href="#/research/fleet">Fleet, routing &amp; network</a>.</p>
            </Section>
            <Section title="Cost breakdown" sub="preliminary cost assumptions">
              <KpiCompare keys={KPI_DEFS.filter((d) => d.group === 'Economic').map((d) => d.key)} base={data.base} treat={data.treat} pcs={data.pcs} name={name} />
              <p className="tiny dim mt">Cost inputs are preliminary and need literature review. Break-even analysis and cost sensitivity: <a href="#/research/economics">Cost &amp; emissions</a>.</p>
            </Section>
            <Section title="Environmental analysis" sub="fuel, electricity, CO₂e">
              <KpiCompare keys={KPI_DEFS.filter((d) => d.group === 'Environmental').map((d) => d.key)} base={data.base} treat={data.treat} pcs={data.pcs} name={name} />
              <p className="tiny dim mt">Operational emissions only (fuel combustion and grid electricity), not a lifecycle assessment.</p>
            </Section>
            <Section title="Statistical confidence intervals" sub={`${data.n} paired replications`}>
              <div className="table-wrap" style={{ maxHeight: 'none' }}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>Outcome</th>
                      <th className="num">Baseline mean ± 95% CI</th>
                      <th className="num">Selected mean ± 95% CI</th>
                      <th className="num">Paired difference (95% CI)</th>
                      <th>Clear difference?</th>
                    </tr>
                  </thead>
                  <tbody>
                    {OUTCOMES.map((o) => {
                      const b = data.base?.[o.key];
                      const t = data.treat?.[o.key];
                      const pc = data.pcs?.[o.key];
                      return (
                        <tr key={o.key}>
                          <td>{o.title}</td>
                          <td className="num">
                            {fmtValue(o.key, b?.mean, o.digits)} ± {fmt(b?.halfWidth, o.digits)}
                          </td>
                          <td className="num">
                            {fmtValue(o.key, t?.mean, o.digits)} ± {fmt(t?.halfWidth, o.digits)}
                          </td>
                          <td className="num">
                            {fmt(pc?.mean, o.digits)} ({fmt(pc?.lo, o.digits)} to {fmt(pc?.hi, o.digits)})
                          </td>
                          <td>{pc?.significant ? 'Yes' : 'No'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="tiny dim mt">Two-sided Student-t intervals across replications. Paired differences use common random numbers: replication r of both strategies shares every random input. More replications narrow the intervals.</p>
            </Section>
            <Section title="Sensitivity analysis" sub="vary one assumption">
              <Sensitivity compareId={compareId} />
            </Section>
            <Section title="Raw experimental data" sub="every replication, downloadable">
              <div className="row mb">
                <button
                  className="btn sm"
                  onClick={() =>
                    downloadCsv(
                      `bloodwing-comparison-${BASELINE_ID}-vs-${compareId}-seed${config.seed}.csv`,
                      data.results.flatMap((r) => KPI_DEFS.map((d) => ({ scenario: r.scenarioId, replication: r.replication, seed: config.seed, kpi: d.key, label: d.label, unit: d.unit, value: r.kpis[d.key] }))),
                    )
                  }
                >
                  Download CSV (all {KPI_DEFS.length} KPIs)
                </button>
                <button className="btn sm" onClick={() => experiment && downloadJson(`bloodwing-experiment-v${MODEL_VERSION}.json`, { ...experiment, results: experiment.results.map(({ record: _record, ...rest }) => rest) })}>
                  Download JSON
                </button>
              </div>
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Strategy</th>
                      <th className="num">Rep.</th>
                      {OUTCOMES.map((o) => (
                        <th key={o.key} className="num">
                          {o.title}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.results.map((r) => (
                      <tr key={`${r.scenarioId}-${r.replication}`}>
                        <td>{r.scenarioId === BASELINE_ID ? 'Baseline' : name}</td>
                        <td className="num">{r.replication + 1}</td>
                        {OUTCOMES.map((o) => (
                          <td key={o.key} className="num">
                            {fmtValue(o.key, r.kpis[o.key], o.digits)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </section>

          <div className="notice" style={{ marginTop: 40 }}>
            <strong>Need full control?</strong> The <a href="#/research/lab">Advanced Research workspace</a> runs all seven scenarios with many replications, sensitivity heatmaps and factorial designs, and documents every assumption. It uses this same configuration and engine.
          </div>
          <p className="tiny dim mt">Synthetic data and preliminary assumptions. Results describe this model, not real hospitals or an approved drone service.</p>
        </>
      )}
    </main>
  );
}
