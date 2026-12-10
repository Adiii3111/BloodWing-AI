import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../state/store';
import { Badge, ChartPanel, Empty, PageHead, Panel, ParamField } from '../components/ui';
import { recomputeKpis, type ExperimentResult, type ReplicationResult } from '../../engine/analysis/experiment';
import { mean } from '../../engine/core/stats';
import { PARAM_DEFS, PARAM_DEF_BY_KEY, getParam, withParam, type ModelParams } from '../../engine/domain/params';
import { SCENARIO_BY_ID } from '../../engine/domain/scenarios';
import { runInWorker } from '../state/worker';
import { fmt, usd } from '../format';
import { downloadCsv } from '../download';

const COST_PARTS = [
  { key: 'costOwnership', label: 'Fleet ownership', color: 'var(--blue2)' },
  { key: 'costEnergy', label: 'Energy & fuel', color: 'var(--cyan)' },
  { key: 'costMaintenance', label: 'Maintenance', color: 'var(--violet)' },
  { key: 'costLabor', label: 'Labour', color: 'var(--amber)' },
  { key: 'costPackaging', label: 'Packaging', color: 'var(--muted)' },
  { key: 'costHolding', label: 'Inventory holding', color: 'var(--green)' },
  { key: 'costWastage', label: 'Wastage', color: 'var(--crimson)' },
];

const ECON_KEYS = PARAM_DEFS.filter((d) => d.group === 'Economics' || d.group === 'Emissions').map((d) => d.key);

/** Experiment's operational parameters with the current economic and emissions parameters. */
function econParams(exp: ExperimentResult, current: ModelParams): ModelParams {
  const p = structuredClone(exp.spec.params);
  p.economics = structuredClone(current.economics);
  p.emissions = structuredClone(current.emissions);
  return p;
}

function meanBy(results: ReplicationResult[], id: string, k: string) {
  return mean(results.filter((r) => r.scenarioId === id).map((r) => r.kpis[k]));
}

export function Economics() {
  const { config, experiment, setExperiment } = useStore();
  const [running, setRunning] = useState<string | null>(null);
  const [beKey, setBeKey] = useState('economics.droneCapexUsd');
  const ids = experiment?.spec.scenarioIds ?? [];
  const droneIds = ids.filter((id) => SCENARIO_BY_ID[id]?.mode === 'drone');
  const groundIds = ids.filter((id) => SCENARIO_BY_ID[id]?.mode === 'ground');
  const [pairA, setPairA] = useState('S6');
  const [pairB, setPairB] = useState('S3');
  const a = droneIds.includes(pairA) ? pairA : droneIds[0];
  const b = groundIds.includes(pairB) ? pairB : groundIds[0];

  const params = experiment ? econParams(experiment, config.params) : null;
  const results = useMemo(() => (experiment && params ? recomputeKpis(experiment.results, params) : null), [experiment, params]);

  const quick = () => {
    setRunning('Running S1–S6 × 3 replications…');
    runInWorker<ExperimentResult>(
      { kind: 'experiment', spec: { name: 'Economics quick comparison', params: config.params, network: config.network, scenarioIds: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'], replications: 3, seed: config.seed } },
      (d, t) => setRunning(`Running ${d}/${t}…`),
    )
      .promise.then(setExperiment)
      .catch(() => undefined)
      .finally(() => setRunning(null));
  };

  const breakEven = useMemo(() => {
    if (!experiment || !params || !a || !b) return null;
    const def = PARAM_DEF_BY_KEY[beKey];
    const diff = (v: number) => {
      const r = recomputeKpis(experiment.results, withParam(params, beKey, v));
      return meanBy(r, a, 'costTotal') - meanBy(r, b, 'costTotal');
    };
    const lo = def.min;
    const hi = def.max;
    const curve = Array.from({ length: 21 }, (_, i) => {
      const v = lo + ((hi - lo) * i) / 20;
      return { v, diff: diff(v) };
    });
    let value: number | null = null;
    const dlo = diff(lo);
    const dhi = diff(hi);
    if (Math.sign(dlo) !== Math.sign(dhi)) {
      let x0 = lo;
      let x1 = hi;
      for (let k = 0; k < 50; k++) {
        const m = (x0 + x1) / 2;
        if (Math.sign(diff(m)) === Math.sign(dlo)) x0 = m;
        else x1 = m;
      }
      value = (x0 + x1) / 2;
    }
    return { def, curve, value, current: getParam(params, beKey), currentDiff: diff(getParam(params, beKey)) };
  }, [experiment, params, a, b, beKey]);

  if (!experiment || !results) {
    return (
      <>
        <PageHead eyebrow="Economics & Sustainability" title="Cost, emissions and break-even" />
        <Panel>
          <Empty>
            <p>Economic analysis uses the replicated results from the Research Lab so that costs carry confidence intervals.</p>
            <button className="btn primary" onClick={quick} disabled={!!running}>
              {running ?? 'Run a quick comparison (S1–S6, 3 replications)'}
            </button>
          </Empty>
        </Panel>
      </>
    );
  }

  const costData = ids.map((id) => ({ id, ...Object.fromEntries(COST_PARTS.map((c) => [c.key, meanBy(results, id, c.key)])) }));
  const co2Data = ids.map((id) => ({ id, ground: meanBy(results, id, 'co2Ground'), drone: meanBy(results, id, 'co2Drone') }));
  return (
    <>
      <PageHead
        eyebrow="Economics & Sustainability"
        title="Cost, emissions and break-even"
        lede="Activity-based costs and operational emissions, recomputed from the stored run records whenever an economic parameter changes — no re-simulation. All monetary and emission factors are preliminary placeholders."
        actions={
          <button className="btn" onClick={quick} disabled={!!running}>
            {running ?? 'Re-run quick comparison'}
          </button>
        }
      />
      <div className="stack">
        <div className="callout small">
          Using experiment of {experiment.results.length} runs ({ids.join(', ')}, {experiment.spec.replications} replications, horizon {experiment.spec.params.sim.horizonDays} d). Operational
          parameters are those of the experiment; economic and emission parameters are the current values below.
        </div>
        <div className="grid g2">
          <ChartPanel title="Mean system cost over the measurement window by component" filename="cost-breakdown" note="Ownership is straight-line depreciation of drones, chargers and vans over the measurement window. Excludes facility construction, regulatory approval and insurance (not modelled).">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={costData} margin={{ top: 6, right: 8, left: 10, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="id" />
                <YAxis tickFormatter={(v: number) => `$${fmt(v / 1000, 0)}k`} />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.03)' }} formatter={(v: number) => usd(v)} />
                <Legend />
                {COST_PARTS.map((c) => (
                  <Bar key={c.key} dataKey={c.key} name={c.label} stackId="c" fill={c.color} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </ChartPanel>
          <ChartPanel title="Operational transport emissions (kg CO₂e)" filename="emissions" note="Tank-to-wheel diesel and grid electricity for charging. Excludes manufacturing, batteries and infrastructure (life-cycle emissions are out of scope).">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={co2Data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="id" />
                <YAxis />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.03)' }} formatter={(v: number) => fmt(v, 1)} />
                <Legend />
                <Bar dataKey="ground" name="Ground (diesel)" stackId="e" fill="var(--amber)" isAnimationActive={false} />
                <Bar dataKey="drone" name="Drone (grid electricity)" stackId="e" fill="var(--cyan)" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartPanel>
        </div>
        <Panel
          title="Unit economics"
          flush
          actions={
            <button className="btn sm ghost" onClick={() => downloadCsv('economics-by-scenario.csv', ids.map((id) => ({ scenario: id, ...Object.fromEntries(['costTotal', 'costTransport', 'costPerUnit', 'costPerAppointment', 'co2Total', 'co2PerUnit', 'fuelL', 'droneKWh', ...COST_PARTS.map((c) => c.key)].map((k) => [k, meanBy(results, id, k)])) })))}>
              CSV
            </button>
          }
        >
          <table className="t">
            <thead>
              <tr>
                <th>Scenario</th>
                <th className="num">Total cost</th>
                <th className="num">Transport cost</th>
                <th className="num">Per delivered unit</th>
                <th className="num">Per fulfilled appt</th>
                <th className="num">CO₂e total (kg)</th>
                <th className="num">CO₂e / unit (kg)</th>
              </tr>
            </thead>
            <tbody>
              {ids.map((id) => (
                <tr key={id}>
                  <td>{SCENARIO_BY_ID[id]?.short}</td>
                  <td className="num">{usd(meanBy(results, id, 'costTotal'))}</td>
                  <td className="num">{usd(meanBy(results, id, 'costTransport'))}</td>
                  <td className="num">{usd(meanBy(results, id, 'costPerUnit'), 2)}</td>
                  <td className="num">{usd(meanBy(results, id, 'costPerAppointment'), 2)}</td>
                  <td className="num">{fmt(meanBy(results, id, 'co2Total'), 1)}</td>
                  <td className="num">{fmt(meanBy(results, id, 'co2PerUnit'), 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        {breakEven && a && b ? (
          <div className="grid g-side">
            <Panel title="Break-even analysis">
              <div className="stack" style={{ gap: 10 }}>
                <div className="grid g2">
                  <label className="field">
                    <span>Drone scenario</span>
                    <select className="input" value={a} onChange={(e) => setPairA(e.target.value)}>
                      {droneIds.map((id) => (
                        <option key={id}>{id}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Ground comparator</span>
                    <select className="input" value={b} onChange={(e) => setPairB(e.target.value)}>
                      {groundIds.map((id) => (
                        <option key={id}>{id}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="field">
                  <span>Parameter to vary</span>
                  <select className="input" value={beKey} onChange={(e) => setBeKey(e.target.value)}>
                    {ECON_KEYS.filter((k) => PARAM_DEF_BY_KEY[k].group === 'Economics').map((k) => (
                      <option key={k} value={k}>
                        {PARAM_DEF_BY_KEY[k].label} ({PARAM_DEF_BY_KEY[k].unit})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="callout small">
                  At the current value ({fmt(breakEven.current, 2)} {breakEven.def.unit}), {a} costs {usd(Math.abs(breakEven.currentDiff))} {breakEven.currentDiff > 0 ? 'more' : 'less'} than {b} over
                  the measurement window.
                  <br />
                  {breakEven.value !== null ? (
                    <>
                      <b style={{ color: 'var(--text)' }}>
                        Break-even at {fmt(breakEven.value, 2)} {breakEven.def.unit}.
                      </b>
                    </>
                  ) : (
                    <>No break-even within the parameter range [{breakEven.def.min}, {breakEven.def.max}].</>
                  )}
                </div>
                <p className="tiny dim">Holding all other parameters and the simulated activity fixed. Break-even on operational quantities (fleet size, demand) requires re-simulation — use the sensitivity tool in the Research Lab with the total-cost KPI.</p>
              </div>
            </Panel>
            <ChartPanel title={`Cost difference ${a} − ${b} vs ${breakEven.def.label}`} filename="break-even">
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={breakEven.curve} margin={{ top: 10, right: 12, left: 10, bottom: 0 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="v" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(v: number) => fmt(v, v > 100 ? 0 : 2)} />
                  <YAxis tickFormatter={(v: number) => `$${fmt(v / 1000, 1)}k`} />
                  <Tooltip formatter={(v: number) => usd(v)} labelFormatter={(v: number) => `${fmt(v, 2)} ${breakEven.def.unit}`} />
                  <ReferenceLine y={0} stroke="var(--dim)" />
                  {breakEven.value !== null && <ReferenceLine x={breakEven.value} stroke="var(--crimson)" strokeDasharray="4 4" />}
                  <ReferenceLine x={breakEven.current} stroke="var(--cyan)" strokeDasharray="2 4" />
                  <Line dataKey="diff" stroke="var(--text)" strokeWidth={2} dot={false} isAnimationActive={false} name="Cost difference" />
                </LineChart>
              </ResponsiveContainer>
            </ChartPanel>
          </div>
        ) : (
          <Panel>
            <Empty>Break-even needs at least one drone and one ground scenario in the experiment.</Empty>
          </Panel>
        )}
        <Panel title={<>Economic and emission parameters <Badge tone="amber">preliminary placeholders</Badge></>}>
          <div className="form-grid">
            {ECON_KEYS.map((k) => (
              <ParamField key={k} k={k} />
            ))}
          </div>
          <p className="tiny dim mt">Editing these values updates this page instantly (recomputed from stored run records). It also restarts the live simulation, since all sections share one configuration.</p>
        </Panel>
      </div>
    </>
  );
}
