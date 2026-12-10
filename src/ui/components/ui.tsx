import { useRef, useState, type ReactNode } from 'react';
import { PARAM_CLASS_LABEL, PARAM_DEF_BY_KEY, getParam, type ParamClass } from '../../engine/domain/params';
import { useStore } from '../state/store';
import { downloadSvg } from '../download';

export function PageHead({ eyebrow, title, lede, actions }: { eyebrow: string; title: string; lede?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        {lede && <p className="page-lede">{lede}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Panel({ title, actions, children, flush, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string }) {
  return (
    <section className={`panel ${className ?? ''}`}>
      {(title || actions) && (
        <div className="panel-head">
          <div className="panel-title">{title}</div>
          {actions && <div className="row tight">{actions}</div>}
        </div>
      )}
      <div className={`panel-body ${flush ? 'flush' : ''}`}>{children}</div>
    </section>
  );
}

/** Panel wrapping a chart, with SVG export. */
export function ChartPanel({ title, children, filename, actions, note }: { title: string; children: ReactNode; filename: string; actions?: ReactNode; note?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <Panel
      title={title}
      actions={
        <>
          {actions}
          <button className="btn sm ghost" onClick={() => downloadSvg(ref.current, `${filename}.svg`)} title="Export chart as SVG">
            SVG
          </button>
        </>
      }
    >
      <div ref={ref}>{children}</div>
      {note && <div className="tiny dim mt">{note}</div>}
    </Panel>
  );
}

export function Stat({ label, value, unit, sub, accent }: { label: string; value: ReactNode; unit?: string; sub?: ReactNode; accent?: 'crimson' | 'cyan' | 'amber' | 'green' }) {
  return (
    <div className={`stat ${accent ? `accent-${accent}` : ''}`}>
      <div className="stat-label" title={label}>
        {label}
      </div>
      <div className="stat-value">
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function Badge({ children, tone, title }: { children: ReactNode; tone?: 'crimson' | 'cyan' | 'amber' | 'green' | 'violet'; title?: string }) {
  return (
    <span className={`badge ${tone ?? ''}`} title={title}>
      {children}
    </span>
  );
}

const CLASS_TONE: Record<ParamClass, 'amber' | 'cyan' | 'violet' | 'green' | undefined> = {
  literature: 'cyan',
  user: undefined,
  synthetic: 'violet',
  preliminary: 'amber',
  validated: 'green',
};

export function ClassBadge({ cls }: { cls: ParamClass }) {
  return <Badge tone={CLASS_TONE[cls]}>{PARAM_CLASS_LABEL[cls]}</Badge>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className={t.id === value ? 'on' : ''} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Seg<T extends string | number>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={String(o.value)} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Meter({ value, max = 100, color = 'var(--cyan)' }: { value: number; max?: number; color?: string }) {
  const w = Math.max(0, Math.min(100, (100 * value) / Math.max(1e-9, max)));
  return (
    <div className="meter">
      <div style={{ width: `${w}%`, background: color }} />
    </div>
  );
}

export function setParamByKey(p: object, key: string, value: number) {
  const [g, k] = key.split('.');
  (p as Record<string, Record<string, number>>)[g][k] = value;
}

/** Editable model parameter bound to the shared configuration, with its classification. */
export function ParamField({ k, compact }: { k: string; compact?: boolean }) {
  const { config, setParams } = useStore();
  const def = PARAM_DEF_BY_KEY[k];
  const current = getParam(config.params, k);
  const [draft, setDraft] = useState<string | null>(null);
  if (!def) return null;
  const commit = (v: number) => {
    if (!Number.isFinite(v)) return;
    const clamped = Math.max(def.min, Math.min(def.max, v));
    setParams((p) => setParamByKey(p, k, clamped));
  };
  return (
    <label className="field" title={`${def.source}${def.description ? `\n\n${def.description}` : ''}`}>
      <span className="row tight" style={{ justifyContent: 'space-between' }}>
        <span>
          {def.label} <span className="dim">({def.unit})</span>
        </span>
        {!compact && <ClassBadge cls={def.cls} />}
      </span>
      <input
        className="input mono"
        type="number"
        min={def.min}
        max={def.max}
        step={def.step}
        value={draft ?? String(current)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null) commit(Number(draft));
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

export function Notice({ children }: { children?: ReactNode }) {
  return (
    <div className="notice">
      <strong>Research prototype.</strong>{' '}
      {children ?? 'Synthetic data only. BloodWing AI is not a clinical decision-support system and not an operational drone service. Results depend on preliminary assumptions that require literature review and faculty input.'}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
