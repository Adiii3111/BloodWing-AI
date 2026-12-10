import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../state/store';
import { Badge, ChartPanel, PageHead, Panel, ParamField, Stat } from '../components/ui';
import { BLOOD_GROUPS, type UnitStatus } from '../../engine/domain/types';
import { hospitalsOf } from '../../engine/domain/network';
import { fmt, simTime } from '../format';
import { downloadCsv } from '../download';

const STATUS_ORDER: UnitStatus[] = ['available', 'reserved', 'in-transit', 'at-hospital', 'allocated', 'awaiting-return', 'transfused', 'expired', 'discarded', 'issued-other'];
const STATUS_TONE: Partial<Record<UnitStatus, 'crimson' | 'cyan' | 'amber' | 'green' | 'violet'>> = {
  reserved: 'violet',
  'in-transit': 'cyan',
  'at-hospital': 'crimson',
  allocated: 'crimson',
  transfused: 'green',
  expired: 'amber',
  discarded: 'amber',
};

export function InventoryPage() {
  const { sim, tick, config } = useStore();
  const [loc, setLoc] = useState('center');
  void tick;
  const inv = sim.inventory;
  const cons = inv.conservation();
  const units = [...inv.units.values()];
  const now = sim.now;

  const byGroup = BLOOD_GROUPS.map((g) => {
    const row: Record<string, number | string> = { group: g, available: 0, reserved: 0 };
    for (const u of units) if (u.group === g && u.location === 'center' && (u.status === 'available' || u.status === 'reserved')) (row[u.status] as number)++;
    return row;
  });

  const ageHist = useMemo(() => {
    const shelf = config.params.supply.shelfLifeDays;
    const width = Math.max(1, Math.ceil(shelf / 8));
    const nb = Math.ceil(shelf / width);
    const bins = Array.from({ length: nb }, (_, i) => ({ bin: `${i * width}–${(i + 1) * width - 1}`, center: 0, hospital: 0, transit: 0 }));
    for (const u of units) {
      if (!(u.status === 'available' || u.status === 'reserved' || u.status === 'at-hospital' || u.status === 'allocated' || u.status === 'in-transit')) continue;
      const rem = (u.expiresAt - now) / 1440;
      const b = bins[Math.min(nb - 1, Math.max(0, Math.floor(rem / width)))];
      if (u.status === 'in-transit') b.transit++;
      else if (u.location === 'center') b.center++;
      else b.hospital++;
    }
    return bins;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim, tick]);

  const series = useMemo(
    () => sim.series.map((p) => ({ day: p.t / 1440, expired: p.expiredCum, transfused: p.transfusedCum, hospital: p.hospitalStock })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sim, sim.series.length],
  );

  const hospitals = hospitalsOf(config.network);
  const hospStock = hospitals.map((h) => {
    const here = units.filter((u) => u.location === h.id && (u.status === 'at-hospital' || u.status === 'allocated' || u.status === 'awaiting-return'));
    const targets = sim.stockTargetsFor(h.id);
    return { h, n: here.length, allocated: here.filter((u) => u.status === 'allocated').length, target: [...targets.values()].reduce((a, b) => a + b, 0) };
  });

  const listed = units
    .filter((u) => (loc === 'center' ? u.location === 'center' && (u.status === 'available' || u.status === 'reserved') : u.location === loc && u.status !== 'transfused' && u.status !== 'expired' && u.status !== 'discarded'))
    .sort((a, b) => a.expiresAt - b.expiresAt);

  return (
    <>
      <PageHead
        eyebrow="Inventory"
        title="Unit-level inventory"
        lede="Every red-cell unit is an individual record with a status machine. Allocation is first-expiring-first-out among compatible units; illegal transitions, double allocation and use of expired units are rejected by the engine."
      />
      <div className="stack">
        <div className="stats">
          <Stat label="Units created" value={cons.created} />
          <Stat label="Center available" value={cons.byStatus.available ?? 0} />
          <Stat label="Reserved" value={cons.byStatus.reserved ?? 0} />
          <Stat label="In transit" value={cons.byStatus['in-transit'] ?? 0} accent="cyan" />
          <Stat label="At hospitals" value={(cons.byStatus['at-hospital'] ?? 0) + (cons.byStatus.allocated ?? 0)} accent="crimson" />
          <Stat label="Transfused" value={cons.byStatus.transfused ?? 0} accent="green" />
          <Stat label="Expired" value={cons.byStatus.expired ?? 0} accent="amber" />
          <Stat
            label="Conservation check"
            value={cons.balanced && cons.locationErrors === 0 ? 'PASS' : 'FAIL'}
            accent={cons.balanced && cons.locationErrors === 0 ? 'green' : 'crimson'}
            sub={`${cons.sum} = ${cons.created} created · ${cons.locationErrors} location errors`}
          />
        </div>
        <Panel title="Blood unit lifecycle">
          <Lifecycle counts={cons.byStatus} created={cons.created} />
        </Panel>
        <Panel title="Unit status ledger">
          <div className="row">
            {STATUS_ORDER.map((s) => (
              <Badge key={s} tone={STATUS_TONE[s]}>
                {s} · {cons.byStatus[s] ?? 0}
              </Badge>
            ))}
          </div>
          <p className="tiny dim mt">Created = Σ units in every status. “Issued-other” is consumption by customers outside the study scope (background demand at the regional center).</p>
        </Panel>
        <div className="grid g2">
          <ChartPanel title="Regional-center stock by blood group" filename="center-stock-by-group">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={byGroup} margin={{ top: 6, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="group" />
                <YAxis allowDecimals={false} />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                <Legend />
                <Bar dataKey="available" stackId="a" fill="var(--muted)" name="Available" isAnimationActive={false} />
                <Bar dataKey="reserved" stackId="a" fill="var(--violet)" name="Reserved" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartPanel>
          <ChartPanel title="Remaining shelf life of units in stock (days)" filename="remaining-shelf-life" note="Units close to the left edge expire soonest; FEFO allocates them first among compatible units.">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={ageHist} margin={{ top: 6, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="bin" />
                <YAxis allowDecimals={false} />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                <Legend />
                <Bar dataKey="center" fill="var(--muted)" name="Center" isAnimationActive={false} />
                <Bar dataKey="transit" fill="var(--cyan)" name="In transit" isAnimationActive={false} />
                <Bar dataKey="hospital" fill="var(--crimson)" name="Hospitals" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartPanel>
        </div>
        <div className="grid g2">
          <Panel title="Scheduled-transfusion stock at hospitals" flush>
            <table className="t">
              <thead>
                <tr>
                  <th>Hospital</th>
                  <th className="num">On hand</th>
                  <th className="num">Allocated</th>
                  <th className="num">Base-stock target</th>
                </tr>
              </thead>
              <tbody>
                {hospStock.map(({ h, n, allocated, target }) => (
                  <tr key={h.id}>
                    <td>{h.name}</td>
                    <td className="num">{n}</td>
                    <td className="num">{allocated}</td>
                    <td className="num">{sim.scenario.strategy === 'replenishment' ? target : <span className="dim">JIT — none</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
          <ChartPanel title="Cumulative transfused and expired" filename="cumulative-transfused-expired">
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={series} margin={{ top: 6, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" type="number" domain={[0, config.params.sim.horizonDays]} tickFormatter={(d: number) => `D${Math.floor(d) + 1}`} />
                <YAxis />
                <Tooltip labelFormatter={(d: number) => simTime(d * 1440)} />
                <Legend />
                <Line dataKey="transfused" name="Transfused (all)" stroke="var(--green)" dot={false} isAnimationActive={false} />
                <Line dataKey="expired" name="Expired" stroke="var(--amber)" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartPanel>
        </div>
        <Panel
          title="Unit browser (FEFO order)"
          flush
          actions={
            <>
              <select className="input" style={{ width: 200, height: 26 }} value={loc} onChange={(e) => setLoc(e.target.value)} aria-label="Location">
                <option value="center">Regional center</option>
                {hospitals.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
              <button
                className="btn sm ghost"
                onClick={() => downloadCsv(`units-${sim.scenario.id}-t${Math.round(now)}.csv`, units.map((u) => ({ ...u, producedAt: Math.round(u.producedAt), expiresAt: Math.round(u.expiresAt) })))}
              >
                CSV (all units)
              </button>
            </>
          }
        >
          <div className="table-wrap" style={{ maxHeight: 360 }}>
            <table className="t">
              <thead>
                <tr>
                  <th>Unit</th>
                  <th>Group</th>
                  <th>Profile</th>
                  <th>Status</th>
                  <th className="num">Age (d)</th>
                  <th className="num">Expires in (d)</th>
                  <th>Appointment</th>
                </tr>
              </thead>
              <tbody>
                {listed.slice(0, 300).map((u) => (
                  <tr key={u.id}>
                    <td className="mono">U{u.id}</td>
                    <td>{u.group}</td>
                    <td>{u.profile === 'STD' ? <span className="dim">STD</span> : <Badge tone="violet">{u.profile}</Badge>}</td>
                    <td>
                      <Badge tone={STATUS_TONE[u.status]}>{u.status}</Badge>
                    </td>
                    <td className="num">{fmt((now - u.producedAt) / 1440, 1)}</td>
                    <td className="num" style={{ color: u.expiresAt - now < 3 * 1440 ? 'var(--amber)' : undefined }}>
                      {fmt((u.expiresAt - now) / 1440, 1)}
                    </td>
                    <td className="mono small">{u.apptId !== undefined ? `#${u.apptId}` : ''}</td>
                  </tr>
                ))}
                {listed.length === 0 && (
                  <tr>
                    <td colSpan={7} className="dim">
                      No units at this location.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Supply, compatibility and replenishment parameters">
          <div className="form-grid">
            {[
              'supply.dailyUnitsMean',
              'supply.backgroundDailyUnitsMean',
              'supply.shelfLifeDays',
              'supply.ageAtReceiptMinDays',
              'supply.ageAtReceiptMaxDays',
              'supply.initialStockDays',
              'supply.minRemainingAfterApptHours',
              'replenishment.coverDays',
              'replenishment.serviceLevel',
              'replenishment.reviewHour',
              'center.returnAcceptProb',
            ].map((k) => (
              <ParamField key={k} k={k} />
            ))}
          </div>
          <div className="row mt small">
            <span className="muted">Compatibility rule:</span>
            <CompatSelect />
          </div>
        </Panel>
      </div>
    </>
  );
}

function CompatSelect() {
  const { config, setParams } = useStore();
  return (
    <select className="input" style={{ width: 320 }} value={config.params.compatibility.rule} onChange={(e) => setParams((p) => (p.compatibility.rule = e.target.value as 'identical' | 'compatible'))}>
      <option value="identical">ABO/RhD-identical only (chronic-transfusion practice)</option>
      <option value="compatible">ABO/RhD-compatible substitution allowed</option>
    </select>
  );
}

function Lifecycle({ counts, created }: { counts: Partial<Record<UnitStatus, number>>; created: number }) {
  const n = (k: UnitStatus) => counts[k] ?? 0;
  const main: { label: string; v: number; color: string }[] = [
    { label: 'Received', v: created, color: 'var(--muted)' },
    { label: 'Available', v: n('available'), color: 'var(--muted)' },
    { label: 'Reserved', v: n('reserved'), color: 'var(--violet)' },
    { label: 'In transit', v: n('in-transit'), color: 'var(--cyan)' },
    { label: 'At hospital', v: n('at-hospital'), color: 'var(--crimson)' },
    { label: 'Allocated', v: n('allocated'), color: 'var(--crimson)' },
    { label: 'Transfused', v: n('transfused'), color: 'var(--green)' },
  ];
  const side: { label: string; v: number; color: string }[] = [
    { label: 'Awaiting return', v: n('awaiting-return'), color: 'var(--amber)' },
    { label: 'Expired', v: n('expired'), color: 'var(--amber)' },
    { label: 'Discarded', v: n('discarded'), color: 'var(--amber)' },
    { label: 'Issued to other customers', v: n('issued-other'), color: 'var(--dim)' },
  ];
  const box = (x: { label: string; v: number; color: string }) => (
    <div key={x.label} style={{ border: '1px solid var(--line-2)', borderTop: `2px solid ${x.color}`, borderRadius: 8, padding: '8px 10px', minWidth: 104, background: 'var(--bg-2)' }}>
      <div className="tiny muted">{x.label}</div>
      <div className="mono" style={{ fontSize: 18 }}>
        {x.v}
      </div>
    </div>
  );
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row tight" style={{ alignItems: 'stretch' }}>
        {main.map((x, i) => (
          <div key={x.label} className="row tight" style={{ alignItems: 'center' }}>
            {box(x)}
            {i < main.length - 1 && <span className="dim">→</span>}
          </div>
        ))}
      </div>
      <div className="row tight">
        <span className="tiny dim" style={{ width: 104 }}>
          Exits
        </span>
        {side.map(box)}
      </div>
      <p className="tiny dim">“Received” counts every unit ever created; the other boxes are current counts. Received = Σ all statuses (conservation).</p>
    </div>
  );
}
