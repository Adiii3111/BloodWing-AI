// Advanced Settings drawer: every scenario and model parameter, reproducibility controls and
// configuration files. Writes to the same shared configuration as the main pages.

import { useEffect, useMemo, useRef, useState } from 'react';
import { PARAM_DEFS } from '../../engine/domain/params';
import { SCENARIOS } from '../../engine/domain/scenarios';
import { MODEL_VERSION } from '../../engine/analysis/experiment';
import { useStore } from '../state/store';
import { ParamField } from './ui';
import { downloadJson } from '../download';

export const ADVANCED_EVENT = 'bloodwing:open-advanced';
export const openAdvanced = () => window.dispatchEvent(new Event(ADVANCED_EVENT));

export function AdvancedSettings({ onClose }: { onClose: () => void }) {
  const { config, fullNetwork, setScenario, setSeed, setHospitalCount, setParams, resetConfig, exportConfig, replaceConfig } = useStore();
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => [...new Set(PARAM_DEFS.map((d) => d.group))], []);
  const query = q.trim().toLowerCase();
  const match = (d: (typeof PARAM_DEFS)[number]) => !query || `${d.label} ${d.key} ${d.group} ${d.description ?? ''}`.toLowerCase().includes(query);
  const totalHospitals = fullNetwork.facilities.filter((f) => f.kind === 'hospital').length;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Advanced settings">
        <div className="drawer-head">
          <div>
            <h2>Advanced settings</h2>
            <div className="small muted">Changes apply everywhere and restart the live simulation.</div>
          </div>
          <button ref={closeRef} className="icon-btn" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close advanced settings">
            <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="drawer-body">
          <input className="input" style={{ marginBottom: 14 }} placeholder="Search all parameters (e.g. battery, buffer, cost)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search parameters" />
          <details className="disclosure" open>
            <summary>
              Delivery strategy <span className="sum-sub">all research scenarios</span>
            </summary>
            <div className="disc-body stack" style={{ gap: 8 }}>
              {SCENARIOS.map((s) => (
                <label key={s.id} className="check" style={{ alignItems: 'flex-start' }}>
                  <input type="radio" name="adv-scenario" checked={config.scenarioId === s.id} onChange={() => setScenario(s.id)} style={{ marginTop: 4 }} />
                  <span>
                    <b>{s.id}</b> {s.name}
                    <span className="small muted" style={{ display: 'block' }}>
                      {s.description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </details>

          <details className="disclosure">
            <summary>
              Reproducibility <span className="sum-sub">random seed · replication</span>
            </summary>
            <div className="disc-body">
              <div className="grid g2">
                <label className="field">
                  <span>Random seed</span>
                  <input className="input" type="number" defaultValue={config.seed} key={`s${config.seed}`} onBlur={(e) => setSeed(Math.round(Number(e.target.value) || 0))} />
                </label>
                <label className="field">
                  <span>Replication index (live run)</span>
                  <input className="input" type="number" min={0} defaultValue={config.replication} key={`r${config.replication}`} onBlur={(e) => setSeed(config.seed, Math.max(0, Math.round(Number(e.target.value) || 0)))} />
                </label>
              </div>
              <p className="small muted mt">
                Every random input (patients, appointments, weather, travel times, failures) comes from a named random stream keyed by seed and replication. Comparisons reuse the same streams for every strategy (common random numbers), so differences come from the strategy, not from luck.
              </p>
            </div>
          </details>

          <details className="disclosure">
            <summary>
              Network <span className="sum-sub">hospitals · sites · restricted airspace</span>
            </summary>
            <div className="disc-body">
              <label className="field">
                <span>Hospitals included</span>
                <select className="input" value={config.hospitalCount ?? totalHospitals} onChange={(e) => setHospitalCount(Number(e.target.value) >= totalHospitals ? null : Number(e.target.value))}>
                  {Array.from({ length: totalHospitals }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} of {totalHospitals}
                    </option>
                  ))}
                </select>
              </label>
              <p className="small muted mt">
                {fullNetwork.name}. Hospitals are shown at approximate public locations with synthetic patient numbers; the regional center and drone base are hypothetical.{' '}
                <a href="#/research/fleet" onClick={onClose}>
                  Open the network editor
                </a>{' '}
                to move sites, add hospitals or change restricted airspace.
              </p>
            </div>
          </details>

          <details className="disclosure">
            <summary>
              Blood compatibility <span className="sum-sub">matching rule · patient groups</span>
            </summary>
            <div className="disc-body">
              <label className="field">
                <span>ABO/RhD matching rule</span>
                <select className="input" value={config.params.compatibility.rule} onChange={(e) => setParams((p) => (p.compatibility.rule = e.target.value as 'identical' | 'compatible'))}>
                  <option value="identical">Identical group only</option>
                  <option value="compatible">ABO/RhD-compatible substitution</option>
                </select>
              </label>
              <p className="small muted mt">
                Patient categories, transfusion intervals and antigen-matching profiles are edited in{' '}
                <a href="#/research/patients" onClick={onClose}>
                  Patients &amp; appointments
                </a>
                .
              </p>
            </div>
          </details>

          <details className="disclosure" open={query ? true : undefined}>
            <summary>
              Model parameters <span className="sum-sub">{PARAM_DEFS.length} parameters with source classification</span>
            </summary>
            <div className="disc-body">
              <div className="stack" style={{ gap: 0 }}>
                {groups.map((g) => {
                  const defs = PARAM_DEFS.filter((d) => d.group === g && match(d));
                  if (defs.length === 0) return null;
                  return (
                    <details key={g} className="disclosure" open={query ? true : undefined}>
                      <summary style={{ fontSize: 14 }}>
                        {g} <span className="sum-sub">{defs.length}</span>
                      </summary>
                      <div className="disc-body form-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
                        {defs.map((d) => (
                          <ParamField key={d.key} k={d.key} />
                        ))}
                      </div>
                    </details>
                  );
                })}
              </div>
              <p className="tiny dim mt">Hover a parameter to see its source and description. Badges show whether a value is synthetic, preliminary (needs literature review or faculty input) or a researcher choice.</p>
            </div>
          </details>
        </div>
        <div className="drawer-foot">
          <button className="btn sm" onClick={() => downloadJson(`bloodwing-config-v${MODEL_VERSION}.json`, exportConfig())}>
            Export configuration
          </button>
          <label className="btn sm" style={{ cursor: 'pointer' }}>
            Import…
            <input
              type="file"
              accept="application/json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  replaceConfig(JSON.parse(await f.text()));
                  setMsg('Configuration imported.');
                } catch {
                  setMsg('That file is not a valid configuration.');
                }
              }}
            />
          </label>
          <button
            className="btn sm ghost"
            onClick={() => {
              if (confirm('Reset every parameter, the network and patient categories to defaults?')) resetConfig();
            }}
          >
            Reset to defaults
          </button>
          {msg && <span className="small muted" style={{ alignSelf: 'center' }}>{msg}</span>}
        </div>
      </aside>
    </>
  );
}
