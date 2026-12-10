import { useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ErrorBar, Legend, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { useStore } from '../state/store';
import { Badge, ChartPanel, Empty, PageHead, Panel, Tabs } from '../components/ui';
import { SCENARIOS, SCENARIO_BY_ID } from '../../engine/domain/scenarios';
import { KPI_BY_KEY, KPI_DEFS } from '../../engine/analysis/kpis';
import { compareToBaseline, factorialEffects, summarizeByScenario, type ExperimentResult, type ExperimentSpec, type FactorDef, type FactorialRun, type GridPoint, type SensitivityPoint } from '../../engine/analysis/experiment';
import { PARAM_DEFS, PARAM_DEF_BY_KEY, getParam } from '../../engine/domain/params';
import { runInWorker, type RunningJob } from '../state/worker';
import { fmt } from '../format';
import { downloadCsv } from '../download';

const SC_COLOR: Record<string, string> = { S1: 'var(--muted)', S2: 'var(--amber)', S3: 'var(--sand)', S4: 'var(--violet)', S5: 'var(--blue2)', S6: 'var(--cyan)', H1: 'var(--green)' };
const HEADLINE = ['fulfilmentRate', 'onTimeFulfilmentRate', 'leadTimeMean', 'hospitalInvAvg', 'wastageRate', 'km', 'costPerUnit', 'co2PerUnit'];

function useJob() {
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useRef<RunningJob<unknown> | null>(null);
  const start = <T,>(j: Parameters<typeof runInWorker>[0], onDone: (r: T) => void) => {
    setError(null);
    setProgress({ done: 0, total: 1, label: 'starting' });
    const r = runInWorker<T>(j, (done, total, label) => setProgress({ done, total, label }));
    job.current = r as RunningJob<unknown>;
    r.promise
      .then((res) => onDone(res))
      .catch((e: Error) => setError(e.message))
      .finally(() => {
        setProgress(null);
        job.current = null;
      });
  };
  const cancel = () => job.current?.cancel();
  return { progress, error, start, cancel };
}

function ProgressBar({ p, onCancel }: { p: { done: number; total: number; label: string }; onCancel: () => void }) {
  return (
    <div className="row small">
      <div className="progress" style={{ flex: 1, minWidth: 160 }}>
        <div style={{ width: `${(100 * p.done) / Math.max(1, p.total)}%` }} />
      </div>
      <span className="mono muted">
        {p.done}/{p.total} · {p.label}
      </span>
      <button className="btn sm ghost" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

function ScenarioPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="row tight">
      {SCENARIOS.map((s) => (
        <label key={s.id} className="check" title={s.name}>
          <input type="checkbox" checked={value.includes(s.id)} onChange={(e) => onChange(e.target.checked ? [...value, s.id].sort((a, b) => SCENARIOS.findIndex((x) => x.id === a) - SCENARIOS.findIndex((x) => x.id === b)) : value.filter((x) => x !== s.id))} />
          {s.id}
        </label>
      ))}
    </div>
  );
}

function ExperimentTab() {
  const { config, experiment, setExperiment } = useStore();
  const [scenarios, setScenarios] = useState<string[]>(experiment?.spec.scenarioIds ?? ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
  const [reps, setReps] = useState(experiment?.spec.replications ?? 5);
  const [seed, setSeed] = useState(experiment?.spec.seed ?? config.seed);
  const [kpi, setKpi] = useState('fulfilmentRate');
  const [baseline, setBaseline] = useState('S1');
  const { progress, error, start, cancel } = useJob();
  const summary = useMemo(() => (experiment ? summarizeByScenario(experiment.results) : null), [experiment]);
  const base = experiment?.spec.scenarioIds.includes(baseline) ? baseline : experiment?.spec.scenarioIds[0];
  const cmp = useMemo(() => (experiment && base ? compareToBaseline(experiment.results, base) : null), [experiment, base]);
  const def = KPI_BY_KEY[kpi];
  const chart = summary
    ? experiment!.spec.scenarioIds.map((id) => ({ id, mean: summary[id][kpi].mean, err: Number.isFinite(summary[id][kpi].halfWidth) ? summary[id][kpi].halfWidth : 0 }))
    : [];
  const run = () => {
    const spec: ExperimentSpec = { name: `Scenario comparison`, params: config.params, network: config.network, scenarioIds: scenarios, replications: reps, seed };
    start<ExperimentResult>({ kind: 'experiment', spec }, setExperiment);
  };
  return (
    <div className="stack">
      <Panel title="Experiment design">
        <div className="stack" style={{ gap: 12 }}>
          <ScenarioPicker value={scenarios} onChange={setScenarios} />
          <div className="row">
            <label className="field" style={{ width: 130 }}>
              <span>Replications</span>
              <input className="input mono" type="number" min={2} max={100} value={reps} onChange={(e) => setReps(Math.max(2, Math.min(100, Number(e.target.value) || 2)))} />
            </label>
            <label className="field" style={{ width: 130 }}>
              <span>Base seed</span>
              <input className="input mono" type="number" value={seed} onChange={(e) => setSeed(Math.round(Number(e.target.value) || 0))} />
            </label>
            <div className="field">
              <span>&nbsp;</span>
              <button className="btn primary" onClick={run} disabled={!!progress || scenarios.length === 0}>
                Run {scenarios.length * reps} simulations
              </button>
            </div>
            <div className="spacer" />
            <p className="tiny dim" style={{ maxWidth: 460 }}>
              Common random numbers: replication r of every scenario uses the same patients, appointments, perturbations, supply and weather. Horizon {config.params.sim.horizonDays} d,
              warm-up {config.params.sim.warmupDays} d. Runs in a background Web Worker.
            </p>
          </div>
          {progress && <ProgressBar p={progress} onCancel={cancel} />}
          {error && <div className="callout crimson small">{error}</div>}
        </div>
      </Panel>
      {!experiment || !summary ? (
        <Panel>
          <Empty>No experiment yet. Run one above — results are shared with Economics (I) and Reports (K).</Empty>
        </Panel>
      ) : (
        <>
          <div className="row small muted">
            <Badge tone="cyan">{experiment.results.length} runs</Badge>
            <span>
              {experiment.spec.replications} replications × {experiment.spec.scenarioIds.length} scenarios · seed {experiment.spec.seed} · {fmt(experiment.runtimeMs / 1000, 1)} s · model v
              {experiment.modelVersion} · {new Date(experiment.createdAt).toLocaleString()}
            </span>
            <div className="spacer" />
            <button
              className="btn sm"
              onClick={() =>
                downloadCsv(
                  'experiment-replications.csv',
                  experiment.results.map((r) => ({ scenario: r.scenarioId, replication: r.replication, seed: experiment.spec.seed, ...r.kpis })),
                )
              }
            >
              CSV · replications
            </button>
            <button
              className="btn sm"
              onClick={() =>
                downloadCsv(
                  'experiment-summary.csv',
                  experiment.spec.scenarioIds.flatMap((id) => KPI_DEFS.map((d) => ({ scenario: id, kpi: d.key, unit: d.unit, ...summary[id][d.key] }))),
                )
              }
            >
              CSV · summary
            </button>
          </div>
          <div className="grid g2">
            <ChartPanel
              title={`${def.label} — mean ± 95% CI`}
              filename={`experiment-${kpi}`}
              actions={
                <select className="input" style={{ width: 230, height: 26 }} value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="KPI">
                  {KPI_DEFS.map((d) => (
                    <option key={d.key} value={d.key}>
                      {d.group} · {d.label}
                    </option>
                  ))}
                </select>
              }
              note={`${def.definition} Unit: ${def.unit}. Error bars: t-based 95% confidence interval across replications.`}
            >
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={chart} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="id" />
                  <YAxis />
                  <Tooltip cursor={{ fill: 'rgba(255,255,255,0.03)' }} formatter={(v: number) => fmt(v, def.digits)} />
                  <Bar dataKey="mean" name={def.label} isAnimationActive={false} fill="var(--cyan)" shape={(props: unknown) => {
                    const p = props as { x: number; y: number; width: number; height: number; payload: { id: string } };
                    return <rect x={p.x} y={p.y} width={p.width} height={Math.max(0, p.height)} fill={SC_COLOR[p.payload.id] ?? 'var(--cyan)'} rx={2} />;
                  }}>
                    <ErrorBar dataKey="err" width={8} stroke="var(--text)" strokeWidth={1.2} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </ChartPanel>
            <Panel
              title="Paired comparison vs baseline"
              flush
              actions={
                <select className="input" style={{ width: 100, height: 26 }} value={base} onChange={(e) => setBaseline(e.target.value)} aria-label="Baseline">
                  {experiment.spec.scenarioIds.map((id) => (
                    <option key={id}>{id}</option>
                  ))}
                </select>
              }
            >
              <div className="table-wrap" style={{ maxHeight: 340 }}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>Scenario</th>
                      <th className="num">Δ mean</th>
                      <th className="num">95% CI</th>
                      <th className="num">% change</th>
                      <th>Significant</th>
                    </tr>
                  </thead>
                  <tbody>
                    {experiment.spec.scenarioIds
                      .filter((id) => id !== base)
                      .map((id) => {
                        const c = cmp![id]?.[kpi];
                        if (!c) return null;
                        const good = def.better === 'neutral' ? undefined : (def.better === 'higher') === c.mean > 0;
                        return (
                          <tr key={id}>
                            <td>{id}</td>
                            <td className="num" style={{ color: c.significant && good !== undefined ? (good ? 'var(--green)' : 'var(--crimson)') : undefined }}>
                              {c.mean > 0 ? '+' : ''}
                              {fmt(c.mean, def.digits)}
                            </td>
                            <td className="num small">
                              [{fmt(c.lo, def.digits)}, {fmt(c.hi, def.digits)}]
                            </td>
                            <td className="num">{fmt(c.pctChange, 1)}%</td>
                            <td>{c.significant ? <Badge tone="cyan">yes (CI excludes 0)</Badge> : <span className="dim small">no</span>}</td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <div className="panel-body tiny dim">Differences are computed within each replication (same random inputs) and then summarised, which removes shared noise. Significance at the 5% level, two-sided, without multiplicity correction.</div>
            </Panel>
          </div>
          <Panel title="Headline KPIs — mean ± 95% CI half-width" flush>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Scenario</th>
                    {HEADLINE.map((k) => (
                      <th key={k} className="num" title={KPI_BY_KEY[k].definition}>
                        {KPI_BY_KEY[k].label} <span className="dim">({KPI_BY_KEY[k].unit})</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {experiment.spec.scenarioIds.map((id) => (
                    <tr key={id}>
                      <td style={{ whiteSpace: 'nowrap' }} title={SCENARIO_BY_ID[id]?.name}>
                        <span style={{ color: SC_COLOR[id] }}>■</span> {SCENARIO_BY_ID[id]?.short ?? id}
                      </td>
                      {HEADLINE.map((k) => (
                        <td key={k} className="num">
                          {fmt(summary[id][k].mean, KPI_BY_KEY[k].digits)} <span className="dim">± {fmt(summary[id][k].halfWidth, KPI_BY_KEY[k].digits)}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <ChartPanel
            title="Trade-off: wastage rate (y) vs scheduled-transfusion fulfilment (x)"
            filename="tradeoff-wastage-fulfilment"
            note="Each point is one replication. Lower-right is better (high fulfilment, low wastage). Wastage includes expiry at the center and hospitals, so centralising inventory does not hide its losses."
          >
            <ResponsiveContainer width="100%" height={320}>
              <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                <CartesianGrid />
                <XAxis type="number" dataKey="x" name="Fulfilment" unit="%" domain={['auto', 'auto']} />
                <YAxis type="number" dataKey="y" name="Wastage" unit="%" domain={['auto', 'auto']} />
                <ZAxis range={[60, 60]} />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} formatter={(v: number) => fmt(v, 2)} />
                <Legend />
                {experiment.spec.scenarioIds.map((id) => (
                  <Scatter
                    key={id}
                    name={id}
                    fill={SC_COLOR[id]}
                    isAnimationActive={false}
                    data={experiment.results.filter((r) => r.scenarioId === id).map((r) => ({ x: r.kpis.fulfilmentRate, y: r.kpis.wastageRate }))}
                  />
                ))}
              </ScatterChart>
            </ResponsiveContainer>
          </ChartPanel>
        </>
      )}
    </div>
  );
}

function linspace(a: number, b: number, n: number, step: number) {
  return Array.from({ length: n }, (_, i) => Math.round((a + ((b - a) * i) / (n - 1)) / step) * step).filter((v, i, arr) => arr.indexOf(v) === i);
}

function SensitivityTab() {
  const { config } = useStore();
  const [key, setKey] = useState('drone.fleetSize');
  const def = PARAM_DEF_BY_KEY[key];
  const [valuesText, setValuesText] = useState('2, 3, 4, 5, 6');
  const [scenarios, setScenarios] = useState<string[]>(['S3', 'S6']);
  const [reps, setReps] = useState(3);
  const [kpi, setKpi] = useState('onTimeFulfilmentRate');
  const [res, setRes] = useState<{ key: string; points: SensitivityPoint[] } | null>(null);
  const { progress, error, start, cancel } = useJob();
  const values = valuesText
    .split(/[,\s]+/)
    .map(Number)
    .filter((v) => Number.isFinite(v));
  const data = res
    ? [...new Set(res.points.map((p) => p.value))].map((v) => {
        const row: Record<string, number> = { value: v };
        for (const p of res.points.filter((x) => x.value === v)) {
          row[p.scenarioId] = p.summary[kpi].mean;
          row[`${p.scenarioId}_err`] = Number.isFinite(p.summary[kpi].halfWidth) ? p.summary[kpi].halfWidth : 0;
        }
        return row;
      })
    : [];
  const kd = KPI_BY_KEY[kpi];
  return (
    <div className="stack">
      <Panel title="One-factor sensitivity sweep">
        <div className="stack" style={{ gap: 12 }}>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="field" style={{ width: 300 }}>
              <span>Parameter</span>
              <select
                className="input"
                value={key}
                onChange={(e) => {
                  const k = e.target.value;
                  setKey(k);
                  const d = PARAM_DEF_BY_KEY[k];
                  setValuesText(linspace(d.min, d.max, 5, d.step).join(', '));
                }}
              >
                {PARAM_DEFS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.group} · {d.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: 1, minWidth: 200 }}>
              <span>
                Values ({def.unit}; current {getParam(config.params, key)})
              </span>
              <input className="input mono" value={valuesText} onChange={(e) => setValuesText(e.target.value)} />
            </label>
            <label className="field" style={{ width: 110 }}>
              <span>Replications</span>
              <input className="input mono" type="number" min={2} max={30} value={reps} onChange={(e) => setReps(Math.max(2, Math.min(30, Number(e.target.value) || 2)))} />
            </label>
          </div>
          <ScenarioPicker value={scenarios} onChange={setScenarios} />
          <div className="row">
            <button
              className="btn primary"
              disabled={!!progress || values.length === 0 || scenarios.length === 0}
              onClick={() =>
                start<SensitivityPoint[]>(
                  { kind: 'sensitivity', spec: { name: 'sensitivity', params: config.params, network: config.network, scenarioIds: scenarios, replications: reps, seed: config.seed }, paramKey: key, values },
                  (points) => setRes({ key, points }),
                )
              }
            >
              Run {values.length * scenarios.length * reps} simulations
            </button>
            {progress && <ProgressBar p={progress} onCancel={cancel} />}
          </div>
          {error && <div className="callout crimson small">{error}</div>}
        </div>
      </Panel>
      {res && (
        <ChartPanel
          title={`${kd.label} vs ${PARAM_DEF_BY_KEY[res.key].label}`}
          filename={`sensitivity-${res.key}-${kpi}`}
          actions={
            <>
              <select className="input" style={{ width: 230, height: 26 }} value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="KPI">
                {KPI_DEFS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button
                className="btn sm ghost"
                onClick={() =>
                  downloadCsv(
                    `sensitivity-${res.key}.csv`,
                    res.points.flatMap((p) => p.results.map((r) => ({ parameter: res.key, value: p.value, scenario: p.scenarioId, replication: r.replication, ...r.kpis }))),
                  )
                }
              >
                CSV
              </button>
            </>
          }
          note="Points are means across replications; error bars are 95% confidence intervals. Common random numbers are used across parameter values."
        >
          <ResponsiveContainer width="100%" height={320}>
            <LineChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="value" type="number" domain={['dataMin', 'dataMax']} />
              <YAxis />
              <Tooltip formatter={(v: number) => fmt(v, kd.digits)} />
              <Legend />
              {[...new Set(res.points.map((p) => p.scenarioId))].map((id) => (
                <Line key={id} dataKey={id} stroke={SC_COLOR[id]} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false}>
                  <ErrorBar dataKey={`${id}_err`} width={5} stroke={SC_COLOR[id]} />
                </Line>
              ))}
            </LineChart>
          </ResponsiveContainer>
        </ChartPanel>
      )}
    </div>
  );
}

function FactorialTab() {
  const { config } = useStore();
  const [factors, setFactors] = useState<FactorDef[]>([
    { key: 'drone.fleetSize', low: 2, high: 6 },
    { key: 'demand.demandScale', low: 0.75, high: 1.5 },
    { key: 'weather.severeEpisodeProbPerDay', low: 0.02, high: 0.2 },
  ]);
  const [scenario, setScenario] = useState('S6');
  const [reps, setReps] = useState(3);
  const [kpi, setKpi] = useState('onTimeFulfilmentRate');
  const [runs, setRuns] = useState<{ factors: FactorDef[]; runs: FactorialRun[] } | null>(null);
  const { progress, error, start, cancel } = useJob();
  const eff = runs ? factorialEffects(runs.runs, runs.factors, kpi)[0] : null;
  const kd = KPI_BY_KEY[kpi];
  return (
    <div className="stack">
      <Panel title={`2^k full factorial design (k ≤ 4)`}>
        <div className="stack" style={{ gap: 10 }}>
          {factors.map((f, i) => (
            <div className="row" key={i}>
              <select className="input" style={{ width: 320 }} value={f.key} onChange={(e) => setFactors(factors.map((x, j) => (j === i ? { ...x, key: e.target.value, low: PARAM_DEF_BY_KEY[e.target.value].min, high: PARAM_DEF_BY_KEY[e.target.value].max } : x)))} aria-label="Factor">
                {PARAM_DEFS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.group} · {d.label}
                  </option>
                ))}
              </select>
              <span className="small muted">low</span>
              <input className="input mono" style={{ width: 90 }} type="number" value={f.low} onChange={(e) => setFactors(factors.map((x, j) => (j === i ? { ...x, low: Number(e.target.value) } : x)))} aria-label="Low level" />
              <span className="small muted">high</span>
              <input className="input mono" style={{ width: 90 }} type="number" value={f.high} onChange={(e) => setFactors(factors.map((x, j) => (j === i ? { ...x, high: Number(e.target.value) } : x)))} aria-label="High level" />
              <span className="tiny dim">{PARAM_DEF_BY_KEY[f.key]?.unit}</span>
              <button className="btn sm ghost" onClick={() => setFactors(factors.filter((_, j) => j !== i))} disabled={factors.length <= 1} aria-label="Remove factor">
                ✕
              </button>
            </div>
          ))}
          <div className="row">
            <button className="btn sm" disabled={factors.length >= 4} onClick={() => setFactors([...factors, { key: 'drone.payloadKg', low: 1.5, high: 4 }])}>
              + Factor
            </button>
            <select className="input" style={{ width: 240 }} value={scenario} onChange={(e) => setScenario(e.target.value)} aria-label="Scenario">
              {SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.short}
                </option>
              ))}
            </select>
            <label className="row tight small muted">
              Replications
              <input className="input mono" style={{ width: 70 }} type="number" min={2} max={20} value={reps} onChange={(e) => setReps(Math.max(2, Math.min(20, Number(e.target.value) || 2)))} />
            </label>
            <button
              className="btn primary"
              disabled={!!progress}
              onClick={() =>
                start<FactorialRun[]>(
                  { kind: 'factorial', spec: { name: 'factorial', params: config.params, network: config.network, scenarioIds: [scenario], replications: reps, seed: config.seed }, factors },
                  (r) => setRuns({ factors: structuredClone(factors), runs: r }),
                )
              }
            >
              Run {2 ** factors.length * reps} simulations
            </button>
          </div>
          {progress && <ProgressBar p={progress} onCancel={cancel} />}
          {error && <div className="callout crimson small">{error}</div>}
        </div>
      </Panel>
      {runs && eff && (
        <div className="grid g2">
          <Panel
            title={`Main effects on ${kd.label} (${kd.unit})`}
            flush
            actions={
              <select className="input" style={{ width: 220, height: 26 }} value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="KPI">
                {KPI_DEFS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
            }
          >
            <table className="t">
              <thead>
                <tr>
                  <th>Factor (low → high)</th>
                  <th className="num">Effect</th>
                  <th className="num">± 95% CI</th>
                </tr>
              </thead>
              <tbody>
                {eff.main.map((m, i) => (
                  <tr key={m.factor}>
                    <td>
                      {PARAM_DEF_BY_KEY[m.factor]?.label}{' '}
                      <span className="dim small">
                        ({runs.factors[i].low} → {runs.factors[i].high})
                      </span>
                    </td>
                    <td className="num">{fmt(m.effect, kd.digits)}</td>
                    <td className="num">{fmt(m.halfWidth, kd.digits)}</td>
                  </tr>
                ))}
                {eff.interactions.map((x) => (
                  <tr key={x.factors.join('×')}>
                    <td className="muted">
                      {PARAM_DEF_BY_KEY[x.factors[0]]?.label} × {PARAM_DEF_BY_KEY[x.factors[1]]?.label}
                    </td>
                    <td className="num">{fmt(x.effect, kd.digits)}</td>
                    <td className="num dim">—</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="panel-body tiny dim">Effect = mean response at the high level − mean at the low level, averaged over the other factors. The CI uses replication-level effect estimates.</div>
          </Panel>
          <Panel
            title="Design points"
            flush
            actions={
              <button
                className="btn sm ghost"
                onClick={() =>
                  downloadCsv(
                    'factorial-runs.csv',
                    runs.runs.flatMap((r) => r.results.map((x) => ({ ...Object.fromEntries(runs.factors.map((f, i) => [f.key, r.levels[i] > 0 ? f.high : f.low])), scenario: r.scenarioId, replication: x.replication, ...x.kpis }))),
                  )
                }
              >
                CSV
              </button>
            }
          >
            <div className="table-wrap" style={{ maxHeight: 340 }}>
              <table className="t">
                <thead>
                  <tr>
                    {runs.factors.map((f) => (
                      <th key={f.key}>{PARAM_DEF_BY_KEY[f.key]?.label}</th>
                    ))}
                    <th className="num">{kd.label}</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.runs.map((r, i) => (
                    <tr key={i}>
                      {r.levels.map((l, j) => (
                        <td key={j} className="mono small">
                          {l > 0 ? <span className="cyan">+ {runs.factors[j].high}</span> : <span className="muted">− {runs.factors[j].low}</span>}
                        </td>
                      ))}
                      <td className="num">{fmt(r.means[kpi], kd.digits)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

function heatColor(t: number) {
  // Sequential single-hue scale from the panel colour to the data colour; t in [0, 1].
  const k = Math.max(0, Math.min(1, t));
  return `color-mix(in srgb, var(--cyan) ${Math.round(8 + 87 * k)}%, var(--panel))`;
}

function HeatmapTab() {
  const { config } = useStore();
  const [keyA, setKeyA] = useState('drone.fleetSize');
  const [keyB, setKeyB] = useState('demand.demandScale');
  const [valsA, setValsA] = useState('2, 3, 4, 6');
  const [valsB, setValsB] = useState('0.5, 1, 1.5, 2');
  const [scenario, setScenario] = useState('S6');
  const [reps, setReps] = useState(2);
  const [kpi, setKpi] = useState('onTimeFulfilmentRate');
  const [res, setRes] = useState<{ keyA: string; keyB: string; a: number[]; b: number[]; points: GridPoint[] } | null>(null);
  const { progress, error, start, cancel } = useJob();
  const parse = (t: string) => t.split(/[,\s]+/).map(Number).filter((v) => Number.isFinite(v));
  const a = parse(valsA);
  const b = parse(valsB);
  const kd = KPI_BY_KEY[kpi];
  const values = res ? res.points.map((p) => p.summary[kpi].mean).filter(Number.isFinite) : [];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const norm = (v: number) => {
    if (!Number.isFinite(v) || hi === lo) return 0.5;
    const t = (v - lo) / (hi - lo);
    return kd.better === 'lower' ? 1 - t : t;
  };
  return (
    <div className="stack">
      <Panel title="Two-parameter sensitivity heatmap">
        <div className="stack" style={{ gap: 10 }}>
          {[
            { k: keyA, setK: setKeyA, v: valsA, setV: setValsA, label: 'Rows' },
            { k: keyB, setK: setKeyB, v: valsB, setV: setValsB, label: 'Columns' },
          ].map((f) => (
            <div className="row" key={f.label}>
              <span className="small muted" style={{ width: 60 }}>
                {f.label}
              </span>
              <select className="input" style={{ width: 300 }} value={f.k} onChange={(e) => f.setK(e.target.value)} aria-label={`${f.label} parameter`}>
                {PARAM_DEFS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.group} · {d.label}
                  </option>
                ))}
              </select>
              <input className="input mono" style={{ flex: 1, minWidth: 160 }} value={f.v} onChange={(e) => f.setV(e.target.value)} aria-label={`${f.label} values`} />
              <span className="tiny dim">{PARAM_DEF_BY_KEY[f.k]?.unit}</span>
            </div>
          ))}
          <div className="row">
            <select className="input" style={{ width: 240 }} value={scenario} onChange={(e) => setScenario(e.target.value)} aria-label="Scenario">
              {SCENARIOS.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.short}
                </option>
              ))}
            </select>
            <label className="row tight small muted">
              Replications
              <input className="input mono" style={{ width: 70 }} type="number" min={1} max={20} value={reps} onChange={(e) => setReps(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
            </label>
            <button
              className="btn primary"
              disabled={!!progress || a.length === 0 || b.length === 0 || keyA === keyB}
              onClick={() =>
                start<GridPoint[]>(
                  { kind: 'grid', spec: { name: 'grid', params: config.params, network: config.network, scenarioIds: [scenario], replications: reps, seed: config.seed }, keyA, valuesA: a, keyB, valuesB: b },
                  (points) => setRes({ keyA, keyB, a, b, points }),
                )
              }
            >
              Run {a.length * b.length * reps} simulations
            </button>
          </div>
          {keyA === keyB && <div className="callout crimson small">Choose two different parameters.</div>}
          {progress && <ProgressBar p={progress} onCancel={cancel} />}
          {error && <div className="callout crimson small">{error}</div>}
        </div>
      </Panel>
      {res && (
        <Panel
          title={`${kd.label} (${kd.unit}) — ${res.points[0]?.scenarioId}`}
          actions={
            <>
              <select className="input" style={{ width: 230, height: 26 }} value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="KPI">
                {KPI_DEFS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button className="btn sm ghost" onClick={() => downloadCsv('sensitivity-grid.csv', res.points.map((p) => ({ [res.keyA]: p.a, [res.keyB]: p.b, scenario: p.scenarioId, ...Object.fromEntries(KPI_DEFS.map((d) => [d.key, p.summary[d.key].mean])) })))}>
                CSV
              </button>
            </>
          }
        >
          <div style={{ overflowX: 'auto' }}>
            <table className="t" style={{ width: 'auto' }}>
              <thead>
                <tr>
                  <th>
                    {PARAM_DEF_BY_KEY[res.keyA]?.label} ↓ / {PARAM_DEF_BY_KEY[res.keyB]?.label} →
                  </th>
                  {res.b.map((v) => (
                    <th key={v} className="num">
                      {v}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {res.a.map((va) => (
                  <tr key={va}>
                    <td className="mono">{va}</td>
                    {res.b.map((vb) => {
                      const p = res.points.find((x) => x.a === va && x.b === vb);
                      const m = p?.summary[kpi].mean ?? NaN;
                      const t = norm(m);
                      return (
                        <td key={vb} className="num" style={{ background: heatColor(t), color: t > 0.55 ? '#fff' : 'var(--text)', minWidth: 88 }} title={`± ${fmt(p?.summary[kpi].halfWidth, kd.digits)} (95% CI half-width)`}>
                          {fmt(m, kd.digits)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tiny dim mt">Cell = mean over replications (hover for the CI half-width). Brighter = better for this KPI ({kd.better === 'neutral' ? 'neutral: brighter = higher' : `${kd.better} is better`}). Common random numbers across cells.</p>
        </Panel>
      )}
    </div>
  );
}

export function ResearchLab() {
  const [tab, setTab] = useState<'experiment' | 'sensitivity' | 'heatmap' | 'factorial'>('experiment');
  return (
    <>
      <PageHead
        eyebrow="Experiments"
        title="Experiments, confidence intervals and designed experiments"
        lede="Replicated scenario comparisons (S1–S6 and the hybrid) with common random numbers, paired differences, one-factor sensitivity sweeps and 2^k factorial designs. All runs execute in the browser."
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'experiment', label: 'Scenario experiment' },
          { id: 'sensitivity', label: 'Sensitivity' },
          { id: 'heatmap', label: 'Sensitivity heatmap' },
          { id: 'factorial', label: 'Factorial design' },
        ]}
      />
      {tab === 'experiment' && <ExperimentTab />}
      {tab === 'sensitivity' && <SensitivityTab />}
      {tab === 'heatmap' && <HeatmapTab />}
      {tab === 'factorial' && <FactorialTab />}
    </>
  );
}
