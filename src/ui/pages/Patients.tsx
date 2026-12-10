import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../state/store';
import { Badge, ChartPanel, PageHead, Panel, ParamField, Stat, Tabs } from '../components/ui';
import { hospitalsOf } from '../../engine/domain/network';
import { BLOOD_GROUPS, type BloodGroup, type PatientCategory } from '../../engine/domain/types';
import { fmt, simTime } from '../format';
import { downloadCsv } from '../download';

const HOSP_COLORS = ['var(--crimson)', 'var(--cyan)', 'var(--amber)', 'var(--green)', 'var(--violet)', 'var(--pink)', 'var(--muted)', 'var(--blue2)', 'var(--sand)'];

function CategoryEditor() {
  const { config, setParams } = useStore();
  const cats = config.params.demand.categories;
  const set = (i: number, k: keyof PatientCategory, v: string) =>
    setParams((p) => {
      const c = p.demand.categories[i] as unknown as Record<string, unknown>;
      c[k] = typeof c[k] === 'number' ? Math.max(0, Number(v) || 0) : v;
      const cc = p.demand.categories[i];
      if (cc.intervalDaysMax < cc.intervalDaysMin) cc.intervalDaysMax = cc.intervalDaysMin;
      if (cc.unitsMax < cc.unitsMin) cc.unitsMax = cc.unitsMin;
      cc.unitsMin = Math.max(1, Math.round(cc.unitsMin));
      cc.unitsMax = Math.max(1, Math.round(cc.unitsMax));
      cc.intervalDaysMin = Math.max(1, cc.intervalDaysMin);
      cc.matchedProb = Math.min(1, cc.matchedProb);
      cc.maxUnitAgeDays = Math.min(p.supply.shelfLifeDays, Math.max(1, cc.maxUnitAgeDays));
    });
  const cols: { k: keyof PatientCategory; label: string; step?: number }[] = [
    { k: 'share', label: 'Share', step: 0.05 },
    { k: 'intervalDaysMin', label: 'Interval min (d)' },
    { k: 'intervalDaysMax', label: 'Interval max (d)' },
    { k: 'unitsMin', label: 'Units min' },
    { k: 'unitsMax', label: 'Units max' },
    { k: 'matchedProb', label: 'P(matched)', step: 0.05 },
    { k: 'maxUnitAgeDays', label: 'Max unit age (d)' },
  ];
  return (
    <Panel
      title="Patient categories (configurable)"
      actions={
        <button
          className="btn sm"
          onClick={() =>
            setParams((p) => {
              p.demand.categories.push({ id: `cat${Date.now() % 100000}`, name: 'New category', share: 0.1, intervalDaysMin: 21, intervalDaysMax: 35, unitsMin: 1, unitsMax: 2, matchedProb: 0.1, maxUnitAgeDays: 42 });
            })
          }
        >
          + Category
        </button>
      }
      flush
    >
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Name</th>
              {cols.map((c) => (
                <th key={c.k} className="num">
                  {c.label}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {cats.map((c, i) => (
              <tr key={c.id}>
                <td>
                  <input className="input" value={c.name} onChange={(e) => set(i, 'name', e.target.value)} aria-label="Category name" />
                </td>
                {cols.map((col) => (
                  <td key={col.k}>
                    <input className="input mono" style={{ width: 82 }} type="number" step={col.step ?? 1} defaultValue={c[col.k] as number} key={`${c.id}-${col.k}-${c[col.k]}`} onBlur={(e) => set(i, col.k, e.target.value)} aria-label={col.label} />
                  </td>
                ))}
                <td>
                  <button className="btn sm ghost" disabled={cats.length <= 1} onClick={() => setParams((p) => p.demand.categories.splice(i, 1))} aria-label="Remove category">
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel-body tiny dim">
        Category values are synthetic placeholders chosen to produce plausible schedules (e.g., transfusion-dependent thalassaemia every 2–5 weeks). They are not clinical guidance and need
        literature review. Max unit age models freshness preferences some protocols apply.
      </div>
    </Panel>
  );
}

function Interventions() {
  const { sim, refresh, config } = useStore();
  const [hours, setHours] = useState(2);
  const [units, setUnits] = useState(2);
  const [msg, setMsg] = useState<string | null>(null);
  const [hosp, setHosp] = useState(hospitalsOf(config.network)[0]?.id ?? '');
  const [group, setGroup] = useState<BloodGroup>('O+');
  const [inHours, setInHours] = useState(30);
  const upcoming = [...sim.appts.values()].filter((a) => a.status === 'scheduled' && a.time - config.params.hospital.prepMin > sim.now).sort((a, b) => a.time - b.time).slice(0, 60);
  const act = (r: string | null, ok: string) => {
    setMsg(r ?? ok);
    refresh();
  };
  return (
    <div className="grid g-side">
      <Panel title="Add a scheduled appointment">
        <div className="stack" style={{ gap: 10 }}>
          <label className="field">
            <span>Hospital</span>
            <select className="input" value={hosp} onChange={(e) => setHosp(e.target.value)}>
              {hospitalsOf(config.network).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid g3">
            <label className="field">
              <span>Blood group</span>
              <select className="input" value={group} onChange={(e) => setGroup(e.target.value as BloodGroup)}>
                {BLOOD_GROUPS.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Units</span>
              <input className="input mono" type="number" min={1} max={8} value={units} onChange={(e) => setUnits(Math.max(1, Math.min(8, Number(e.target.value) || 1)))} />
            </label>
            <label className="field">
              <span>In hours</span>
              <input className="input mono" type="number" min={1} value={inHours} onChange={(e) => setInHours(Math.max(1, Number(e.target.value) || 1))} />
            </label>
          </div>
          <button
            className="btn primary"
            onClick={() => {
              const cat = config.params.demand.categories[0];
              const r = sim.addAppointment({ patientId: `MANUAL-${Date.now() % 100000}`, hospitalId: hosp, categoryId: cat.id, group, profile: null, maxUnitAgeDays: cat.maxUnitAgeDays, units, time: sim.now + inHours * 60 });
              act(typeof r === 'string' ? r : null, typeof r === 'string' ? '' : `Added appointment #${r.id} at ${simTime(r.time)}.`);
            }}
          >
            Add appointment at {simTime(sim.now + inHours * 60)}
          </button>
          {msg && <div className="callout small">{msg}</div>}
          <p className="tiny dim">Interventions apply to the live simulation only and are lost on reset. The JIT engine replans at the next planning epoch.</p>
        </div>
      </Panel>
      <Panel
        title="Upcoming appointments — intervene"
        actions={
          <>
            <span className="tiny muted">Shift</span>
            <input className="input mono" style={{ width: 60, height: 26 }} type="number" value={hours} onChange={(e) => setHours(Number(e.target.value) || 0)} aria-label="Reschedule hours" />
            <span className="tiny muted">h · Qty</span>
            <input className="input mono" style={{ width: 52, height: 26 }} type="number" min={1} value={units} onChange={(e) => setUnits(Math.max(1, Number(e.target.value) || 1))} aria-label="New quantity" />
          </>
        }
        flush
      >
        <div className="table-wrap" style={{ maxHeight: 380 }}>
          <table className="t">
            <thead>
              <tr>
                <th>#</th>
                <th>Time</th>
                <th>Hospital</th>
                <th>Patient</th>
                <th>Group</th>
                <th className="num">Units</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {upcoming.map((a) => (
                <tr key={a.id}>
                  <td className="mono">{a.id}</td>
                  <td className="mono small">{simTime(a.time)}</td>
                  <td>{a.hospitalId}</td>
                  <td className="small muted">{a.patientId}</td>
                  <td>
                    {a.group}
                    {a.profile && <Badge tone="violet">{a.profile}</Badge>}
                  </td>
                  <td className="num">{a.units}</td>
                  <td>
                    <div className="row tight">
                      <button className="btn sm" onClick={() => act(sim.intervene({ apptId: a.id, kind: 'cancel' }), `Cancelled #${a.id}; reserved units released.`)}>
                        Cancel
                      </button>
                      <button className="btn sm" onClick={() => act(sim.intervene({ apptId: a.id, kind: 'reschedule', newTime: a.time + hours * 60 }), `Rescheduled #${a.id} by ${hours} h.`)}>
                        Shift
                      </button>
                      <button className="btn sm" onClick={() => act(sim.intervene({ apptId: a.id, kind: 'quantity', newUnits: units }), `Changed #${a.id} to ${units} units.`)}>
                        Qty
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {upcoming.length === 0 && (
                <tr>
                  <td colSpan={7} className="dim">
                    No appointments open to intervention.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function Patients() {
  const { sim, config, tick } = useStore();
  const [tab, setTab] = useState<'schedule' | 'patients' | 'categories' | 'interventions'>('schedule');
  const hospitals = hospitalsOf(config.network);
  const patients = sim.demand.patients;
  const appts = [...sim.appts.values()];
  void tick;
  const calendar = useMemo(() => {
    const days: Record<string, number | string>[] = [];
    for (let d = 0; d < config.params.sim.horizonDays; d++) {
      const row: Record<string, number | string> = { day: `D${d + 1}` };
      for (const h of hospitals) row[h.id] = 0;
      days.push(row);
    }
    for (const a of sim.demand.appointments) {
      const d = Math.floor(a.time / 1440);
      if (days[d] && a.status !== 'cancelled') days[d][a.hospitalId] = (days[d][a.hospitalId] as number) + 1;
    }
    return days;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim]);
  const byCat = config.params.demand.categories.map((c) => ({ c, n: patients.filter((p) => p.categoryId === c.id).length }));
  const perturbed = sim.demand.perturbations.length;
  return (
    <>
      <PageHead
        eyebrow="Patients & appointments"
        title="Synthetic patients and scheduled transfusions"
        lede="The patient generator creates synthetic chronically transfused patients per hospital and expands them into appointments over the horizon, with cancellations, reschedules and quantity changes revealed at random notice times."
      />
      <div className="stack">
        <div className="stats">
          <Stat label="Synthetic patients" value={patients.length} accent="crimson" />
          {byCat.map(({ c, n }) => (
            <Stat key={c.id} label={c.name} value={n} sub={`${fmt((100 * n) / Math.max(1, patients.length), 0)}% of patients`} />
          ))}
          <Stat label="Appointments" value={appts.length} sub={`${appts.filter((a) => a.manual).length} manual`} />
          <Stat label="Schedule changes" value={perturbed} sub="cancel / reschedule / quantity" accent="amber" />
        </div>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'schedule', label: 'Schedule' },
            { id: 'patients', label: 'Patient register' },
            { id: 'categories', label: 'Categories & demand' },
            { id: 'interventions', label: 'Interventions' },
          ]}
        />
        {tab === 'schedule' && (
          <ChartPanel title="Scheduled appointments per day by hospital" filename="appointments-per-day" note="Excludes appointments cancelled in advance. Weekend clinic days depend on the clinic-days-per-week setting.">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={calendar} margin={{ top: 6, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" interval={Math.ceil(calendar.length / 18)} />
                <YAxis allowDecimals={false} />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                <Legend />
                {hospitals.map((h, i) => (
                  <Bar key={h.id} dataKey={h.id} stackId="a" fill={HOSP_COLORS[i % HOSP_COLORS.length]} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </ChartPanel>
        )}
        {tab === 'patients' && (
          <Panel
            title={`Patient register (${patients.length}, synthetic)`}
            flush
            actions={
              <button className="btn sm ghost" onClick={() => downloadCsv('synthetic-patients.csv', patients.map((p) => ({ ...p, profile: p.profile ?? 'STD' })))}>
                CSV
              </button>
            }
          >
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Hospital</th>
                    <th>Category</th>
                    <th>Group</th>
                    <th>Profile</th>
                    <th className="num">Interval (d)</th>
                    <th className="num">Typical units</th>
                    <th className="num">Appointments</th>
                  </tr>
                </thead>
                <tbody>
                  {patients.slice(0, 400).map((p) => (
                    <tr key={p.id}>
                      <td className="mono small">{p.id}</td>
                      <td>{p.hospitalId}</td>
                      <td>{config.params.demand.categories.find((c) => c.id === p.categoryId)?.name ?? p.categoryId}</td>
                      <td>{p.group}</td>
                      <td>{p.profile ? <Badge tone="violet">{p.profile}</Badge> : <span className="dim">—</span>}</td>
                      <td className="num">{fmt(p.intervalDays, 0)}</td>
                      <td className="num">{p.unitsTypical}</td>
                      <td className="num">{appts.filter((a) => a.patientId === p.id).length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
        {tab === 'categories' && (
          <div className="stack">
            <CategoryEditor />
            <Panel title="Demand and schedule-change parameters">
              <div className="form-grid">
                {['demand.demandScale', 'demand.clinicStartHour', 'demand.clinicEndHour', 'demand.concentration', 'demand.clinicDaysPerWeek', 'demand.confirmLeadHours', 'demand.cancelProb', 'demand.lateCancelShare', 'demand.rescheduleProb', 'demand.quantityChangeProb'].map((k) => (
                  <ParamField key={k} k={k} />
                ))}
              </div>
              <p className="tiny dim mt">Patients per hospital are set in the network editor (F). Changing any value regenerates the synthetic population and restarts the live simulation.</p>
            </Panel>
          </div>
        )}
        {tab === 'interventions' && <Interventions />}
      </div>
    </>
  );
}
