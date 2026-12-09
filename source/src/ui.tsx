import React, { useState } from 'react';
import type { Exercise } from './lib/types';
import { EX_IMG } from './data/media';

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
    return <div className={`ld-card ${className}`}>{children}</div>;
}

type BtnProps = {
    children: React.ReactNode; onClick?: () => void;
    variant?: 'primary' | 'ghost' | 'quiet' | 'danger'; size?: 'lg' | 'md' | 'sm';
    disabled?: boolean; full?: boolean; ariaLabel?: string;
};
export function Btn({ children, onClick, variant = 'quiet', size = 'md', disabled, full, ariaLabel }: BtnProps) {
    return <button type="button" aria-label={ariaLabel} disabled={disabled} onClick={onClick}
        className={`ld-btn ld-btn-${variant} ld-btn-${size}${full ? ' ld-btn-full' : ''}`}>{children}</button>;
}

export function Chip({ children, active, onClick }: { children: React.ReactNode; active?: boolean; onClick?: () => void }) {
    return <button type="button" aria-pressed={!!active} onClick={onClick} className={`ld-chip${active ? ' is-on' : ''}`}>{children}</button>;
}

export function Stat({ value, label, sub, tone }: { value: React.ReactNode; label: string; sub?: string; tone?: 'accent' }) {
    return <div className="ld-stat">
        <div className={`ld-stat-v${tone === 'accent' ? ' is-accent' : ''}`} dir="ltr">{value}</div>
        <div className="ld-stat-l">{label}</div>
        {sub ? <div className="ld-stat-s">{sub}</div> : null}
    </div>;
}

export function Num({ value, onChange, step = 1, min = 0, max = 999, suffix }: { value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; suffix?: string }) {
    const [draft, setDraft] = useState<string | null>(null);
    const set = (n: number) => onChange(Math.min(max, Math.max(min, Math.round(n * 100) / 100)));
    const commit = (raw: string) => {
        const n = parseFloat(raw.replace(',', '.'));
        if (Number.isFinite(n)) set(n);
        setDraft(null);
    };
    return <div className="ld-num" dir="ltr">
        <button type="button" aria-label="minus" onClick={() => set(value - step)} className="ld-num-b">-</button>
        {draft === null
            ? <button type="button" className="ld-num-v" onClick={() => setDraft(String(value))}>{value}{suffix ? <span className="ld-num-s">{suffix}</span> : null}</button>
            : <input
                className="ld-num-i"
                type="text"
                inputMode="decimal"
                autoFocus
                value={draft}
                aria-label="value"
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => commit(draft)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft); } }}
            />}
        <button type="button" aria-label="plus" onClick={() => set(value + step)} className="ld-num-b">+</button>
    </div>;
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
    return <button type="button" onClick={() => onChange(!on)} className="ld-toggle-row" aria-pressed={on}>
        <span>{label}</span>
        <span className={`ld-toggle${on ? ' is-on' : ''}`}><span className="ld-toggle-knob" /></span>
    </button>;
}

export function Seg<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
    return <div className="ld-seg">{options.map((o) => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)} className={`ld-seg-b${o.id === value ? ' is-on' : ''}`}>{o.label}</button>
    ))}</div>;
}

export function Bars({ rows, unit }: { rows: { label: string; value: number }[]; unit?: string }) {
    const max = Math.max(1, ...rows.map((r) => r.value));
    return <div className="ld-bars">
        {rows.map((r) => (
            <div key={r.label} className="ld-bar-row">
                <div className="ld-bar-l">{r.label}</div>
                <div className="ld-bar-track"><div className="ld-bar-fill" style={{ width: `${Math.round((r.value / max) * 100)}%` }} /></div>
                <div className="ld-bar-v" dir="ltr">{r.value}{unit ? <span className="ld-bar-u">{unit}</span> : null}</div>
            </div>
        ))}
    </div>;
}

export function Line({ points, height = 64, accent }: { points: number[]; height?: number; accent?: boolean }) {
    const w = 300;
    const h = height;
    if (points.length < 2) return <div className="ld-line-empty" style={{ height: h }} />;
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;
    const d = points.map((p, i) => {
        const x = (i / (points.length - 1)) * w;
        const y = h - ((p - min) / span) * (h - 8) - 4;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    return <svg className="ld-line" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="trend">
        <path d={`${d} L${w},${h} L0,${h} Z`} className={`ld-line-fill${accent ? ' is-accent' : ''}`} />
        <path d={d} className={`ld-line-stroke${accent ? ' is-accent' : ''}`} />
    </svg>;
}

export function Figure({ ex, height = 168, playing = true }: { ex: Exercise; height?: number; playing?: boolean }) {
    const imgs = ex.ek ? EX_IMG[ex.ek] : undefined;
    if (!imgs) return <div className="ld-fig-icon" style={{ height }}><Icon name={ex.icon || 'other'} /></div>;
    return <div className="ld-fig" style={{ height }} aria-hidden="true">
        <div className={`ld-fig-a${playing ? ' is-anim' : ''}`} style={{ WebkitMaskImage: `url(${imgs[0]})`, maskImage: `url(${imgs[0]})` }} />
        <div className={`ld-fig-b${playing ? ' is-anim' : ''}`} style={{ WebkitMaskImage: `url(${imgs[1]})`, maskImage: `url(${imgs[1]})` }} />
    </div>;
}

export function Icon({ name, size = 28 }: { name: string; size?: number }) {
    const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
    const paths: Record<string, React.ReactNode> = {
        walk: <><circle cx="13" cy="5" r="2" {...s} /><path d="M12 8l-2 5 3 2 1 5M10 13l-3 3M15 15l2 5" {...s} /></>,
        treadmill: <><path d="M4 17h11l3-9M7 17V9h4" {...s} /><circle cx="9" cy="6" r="1.6" {...s} /></>,
        run: <><circle cx="14" cy="5" r="2" {...s} /><path d="M13 8l-3 4 3 2v6M10 12l-4 2M13 14l4 2" {...s} /></>,
        bike: <><circle cx="7" cy="16" r="3.4" {...s} /><circle cx="18" cy="16" r="3.4" {...s} /><path d="M7 16l4-7h4l3 7M11 9h5" {...s} /></>,
        rower: <><path d="M4 15h12l4-4M8 15V9M6 9h5" {...s} /><circle cx="16" cy="8" r="1.8" {...s} /></>,
        elliptical: <><ellipse cx="12" cy="14" rx="7" ry="4" {...s} /><path d="M12 10V4M9 4h6" {...s} /></>,
        stairs: <><path d="M4 19h4v-4h4v-4h4V7h4" {...s} /></>,
        rope: <><path d="M5 6c3 8 11 8 14 0M5 6v3M19 6v3" {...s} /><circle cx="12" cy="17" r="2" {...s} /></>,
        outdoor: <><path d="M4 19l5-9 3 5 3-7 5 11z" {...s} /></>,
        other: <><circle cx="12" cy="12" r="7" {...s} /></>,
    };
    return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{paths[name] || paths.other}</svg>;
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
    if (!open) return null;
    return <div className="ld-sheet-wrap" role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" className="ld-sheet-scrim" aria-label="close" onClick={onClose} />
        <div className="ld-sheet">
            <div className="ld-sheet-head">
                <div className="ld-sheet-title">{title}</div>
                <Btn size="sm" onClick={onClose} ariaLabel="close">x</Btn>
            </div>
            <div className="ld-sheet-body">{children}</div>
        </div>
    </div>;
}
