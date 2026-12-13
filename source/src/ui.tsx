import React, { useEffect, useRef, useState } from 'react';
import type { Exercise } from './lib/types';
import { EX_IMG } from './data/media';
import { PLATE_SIZES } from './data/plate-sizes';
import { clipOf, gridOf } from './data/gym-bro';
import type { Clip, Grid } from './data/gym-bro';

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
    return <div className={`ld-card ${className}`}>{children}</div>;
}

type BtnProps = {
    children: React.ReactNode; onClick?: () => void;
    variant?: 'primary' | 'ghost' | 'quiet' | 'danger'; size?: 'lg' | 'md' | 'sm';
    disabled?: boolean; full?: boolean; ariaLabel?: string; className?: string;
};
export function Btn({ children, onClick, variant = 'quiet', size = 'md', disabled, full, ariaLabel, className = '' }: BtnProps) {
    return <button type="button" aria-label={ariaLabel} disabled={disabled} onClick={onClick}
        className={`ld-btn ld-btn-${variant} ld-btn-${size}${full ? ' ld-btn-full' : ''} ${className}`}>{children}</button>;
}

export function Chip({ children, active, onClick }: { children: React.ReactNode; active?: boolean; onClick?: () => void }) {
    return <button type="button" aria-pressed={!!active} onClick={onClick} className={`ld-chip${active ? ' is-on' : ''}`}>{children}</button>;
}

export function Stat({ value, valueText, label, sub, tone }: { value: React.ReactNode; valueText?: string; label: string; sub?: string; tone?: 'accent' }) {
    return <div className="ld-stat">
        <div className={`ld-stat-v${tone === 'accent' ? ' is-accent' : ''}`} dir={valueText ? undefined : 'ltr'}>{valueText || value}</div>
        <div className="ld-stat-l">{label}</div>
        {sub ? <div className="ld-stat-s">{sub}</div> : null}
    </div>;
}

export function Num({ value, onChange, step = 1, min = 0, max = 999, suffix, label }: { value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; suffix?: string; label?: string }) {
    const [draft, setDraft] = useState<string | null>(null);
    const set = (n: number) => onChange(Math.min(max, Math.max(min, Math.round(n * 100) / 100)));
    const commit = (raw: string) => {
        const n = parseFloat(raw.replace(',', '.'));
        if (Number.isFinite(n)) set(n);
        setDraft(null);
    };
    return <div className="ld-num" dir="ltr">
        <button type="button" aria-label={label ? `${label} -` : 'minus'} onClick={() => set(value - step)} className="ld-num-b">−</button>
        {draft === null
            ? <button type="button" className="ld-num-v" onClick={() => setDraft(String(value))}>{value}{suffix ? <span className="ld-num-s">{suffix}</span> : null}</button>
            : <input
                className="ld-num-i"
                type="text"
                inputMode="decimal"
                autoFocus
                value={draft}
                aria-label={label || 'value'}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => commit(draft)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft); } }}
            />}
        <button type="button" aria-label={label ? `${label} +` : 'plus'} onClick={() => set(value + step)} className="ld-num-b">+</button>
    </div>;
}

/** Large one-handed control: minus on the left, editable number, plus on the right. */
export function Stepper({ value, onChange, step = 2.5, min = 0, max = 600, label, unit, decimals = 1 }: {
    value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number;
    label: string; unit?: string; decimals?: number;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const round = (n: number) => Math.round(n * 10 ** decimals) / 10 ** decimals;
    const set = (n: number) => onChange(round(Math.min(max, Math.max(min, n))));
    const commit = (raw: string) => {
        const n = parseFloat(raw.replace(',', '.'));
        if (Number.isFinite(n)) set(n);
        setDraft(null);
    };
    return <div className="ld-stepper" dir="ltr">
        <button type="button" className="ld-stepper-b" aria-label={`${label} −${step}`} onClick={() => set(value - step)}>−</button>
        {draft === null
            ? <button type="button" className="ld-stepper-v" aria-label={`${label}: ${value}${unit ? ' ' + unit : ''}. Tap to type`} onClick={() => setDraft(String(value))}>
                <span className="ld-stepper-n">{value}</span>{unit ? <span className="ld-stepper-u">{unit}</span> : null}
            </button>
            : <input className="ld-stepper-i" type="text" inputMode="decimal" autoFocus value={draft} aria-label={label}
                onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft); } }} />}
        <button type="button" className="ld-stepper-b" aria-label={`${label} +${step}`} onClick={() => set(value + step)}>+</button>
    </div>;
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
    return <button type="button" onClick={() => onChange(!on)} className="ld-toggle-row" aria-pressed={on}>
        <span>{label}</span>
        <span className={`ld-toggle${on ? ' is-on' : ''}`}><span className="ld-toggle-knob" /></span>
    </button>;
}

export function Seg<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label?: string }) {
    return <div className="ld-seg" role="group" aria-label={label}>{options.map((o) => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)} aria-pressed={o.id === value} className={`ld-seg-b${o.id === value ? ' is-on' : ''}`}>{o.label}</button>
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

/* A Batch-01 draft poster, drawn in place of the library's drawing for the three
   exercises the batch built.

   The poster is an <img loading="lazy">: nothing is fetched for a card that is not
   on screen, and a card shows a still, which is what a card is for.

   The ⓘ sheet keeps a slot for a motion clip. It is empty: the batch's cartoon
   motion may not explain an exercise (the owner's ruling, 13 Dec 2026), and a
   replacement has to be approved footage rather than something drawn here. When
   that footage exists, `clip.demo` gets its URL and the <video> below is what
   plays it. With «reduce motion» asked for, the still stays. */
export function DraftClip({ clip, height, playing }: { clip: Clip; height: number; playing: boolean }) {
    const reduced = useRef(false);
    const [play, setPlay] = useState(false);
    useEffect(() => {
        reduced.current = typeof window !== 'undefined' && !!window.matchMedia
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        setPlay(!!clip.demo && playing && !reduced.current);
    }, [playing, clip.demo]);
    return <div className="gb-clip" style={{ height }} data-clip={play ? 'demo' : 'poster'} aria-hidden="true">
        {play && clip.demo
            ? <video className="gb-clip-v" src={clip.demo} poster={clip.poster} autoPlay muted loop playsInline preload="metadata" data-gym="clip" />
            : <img className="gb-clip-p" src={clip.poster} alt="" loading="lazy" decoding="async" data-gym="clip-poster" />}
    </div>;
}

/* The coloured grid the approved direction asks for, in place of the masked line
   art. One image per exercise, `cols` x `rows` frames; the card shows one cell and
   the info sheet shows the whole sheet, because the sequence is the explanation.

   The cell is drawn by moving the whole image inside a clipping box, so the file
   stays one file per exercise and the crop is arithmetic from the manifest. Both
   sizes come from the manifest's own width and height, so the drawing keeps its
   aspect instead of being stretched to a number in this file.

   `loading="lazy"` on both: a library of 87 of these fetches only the cards the
   person actually scrolled to, and the sheet fetches nothing until it opens. */
export function GridFigure({ grid, full }: { grid: Grid; full: boolean }) {
    if (full) {
        return <div className="gb-grid-full" data-gym="grid" style={{ aspectRatio: `${grid.width} / ${grid.height}` }}>
            <img src={grid.file} alt="" loading="lazy" decoding="async" />
        </div>;
    }
    const [col, row] = grid.cell;
    /* The card's box is square, the way every other card's drawing box is, and the
       cell is cropped to that square from its middle: one cell's height is the box,
       and whatever the cell has beyond that width is cut equally on both sides.
       Same file, same pixels, no second image; the numbers come from the manifest. */
    const cellW = (grid.width / grid.cols) * grid.rows / grid.height * 100;
    const imgW = grid.width * grid.rows / grid.height * 100;
    return <div className="gb-grid-cell" data-gym="grid-cell" style={{ aspectRatio: '1 / 1' }}>
        <img src={grid.file} alt="" loading="lazy" decoding="async"
            style={{
                width: `${imgW}%`, height: `${grid.rows * 100}%`,
                left: `${-(col * cellW) - (cellW - 100) / 2}%`, top: `${-row * 100}%`,
            }} />
    </div>;
}

export function Figure({ ex, height = 168, playing = true, clip = playing }: {
    ex: Exercise; height?: number; playing?: boolean;
    /** Whether a Batch-01 clip may move here. The session passes false: on the set
        screen the poster is a still, and the loop is what ⓘ is for. */
    clip?: boolean;
}) {
    /* A manifest entry wins: the grid is the display the owner asked for. Without
       one, three exercises carry a Batch-01 poster, and the rest of the library
       keeps its Everkinetic plates below. */
    const grid = gridOf(ex.id);
    if (grid) return <GridFigure grid={grid} full={false} />;
    const draft = clipOf(ex.id);
    if (draft) return <DraftClip clip={draft} height={height} playing={clip} />;
    /* A frame is drawn only when it is a whole figure: 0130 is a torso with no
       head and no legs, and 0080-b is a region drawing beside a good 0080-a.
       The rule is the file's own size (scripts/plate-audit.mjs), never the
       exercise it is meant to be, because the mapping is what was wrong. One
       good frame is still a correct drawing, so the decision is per frame. */
    const frames = ex.ek ? EX_IMG[ex.ek] : undefined;
    const whole = (i: number) => {
        const size = ex.ek ? PLATE_SIZES[`${ex.ek}-${i === 0 ? 'a' : 'b'}`] : undefined;
        return !!size && size[0] >= 400;
    };
    const a = frames && whole(0) ? frames[0] : undefined;
    const b = frames && whole(1) ? frames[1] : undefined;
    if (!a && !b) return <div className="ld-fig-icon" style={{ height }}><Icon name={ex.icon || 'other'} size={Math.round(height * 0.55)} /></div>;
    return <div className="ld-fig" style={{ height }} aria-hidden="true">
        {a ? <div className={`ld-fig-a${playing && b ? ' is-anim' : ''}`} style={{ WebkitMaskImage: `url(${a})`, maskImage: `url(${a})` }} /> : null}
        {b ? <div className={`ld-fig-b${playing ? ' is-anim' : ''}`} style={{ WebkitMaskImage: `url(${b})`, maskImage: `url(${b})` }} /> : null}
    </div>;
}

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export function Icon({ name, size = 28 }: { name: string; size?: number }) {
    const paths: Record<string, React.ReactNode> = {
        today: <><path d="M4 6h16v14H4z" {...S} /><path d="M4 10h16M8 4v4M16 4v4" {...S} /><path d="M9 14l2 2 4-4" {...S} /></>,
        plans: <><path d="M5 4h11l3 3v13H5z" {...S} /><path d="M8 9h7M8 13h7M8 17h4" {...S} /></>,
        library: <><path d="M4 5h6v14H4zM14 5h6v14h-6z" {...S} /><path d="M4 9h6M14 9h6" {...S} /></>,
        progress: <><path d="M4 19V5M4 19h16" {...S} /><path d="M7 15l4-4 3 2 4-6" {...S} /></>,
        settings: <><circle cx="12" cy="12" r="3" {...S} /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" {...S} /></>,
        plank: <><circle cx="7" cy="9" r="1.8" {...S} /><path d="M9 10l6 2 4-1M9 10l-2 6M11 11l2 6M15 12l1 5" {...S} /><path d="M4 18h16" {...S} /></>,
        swap: <><path d="M4 8h12l-3-3M20 16H8l3 3" {...S} /></>,
        undo: <><path d="M9 7L4 12l5 5" {...S} /><path d="M4 12h10a5 5 0 015 5v1" {...S} /></>,
        play: <><path d="M8 5l11 7-11 7z" {...S} /></>,
        check: <><path d="M5 12l4 4 10-10" {...S} /></>,
        cardio: <><path d="M3 12h4l2-4 3 8 2-4h7" {...S} /></>,
        walk: <><circle cx="13" cy="5" r="2" {...S} /><path d="M12 8l-2 5 3 2 1 5M10 13l-3 3M15 15l2 5" {...S} /></>,
        treadmill: <><path d="M4 17h11l3-9M7 17V9h4" {...S} /><circle cx="9" cy="6" r="1.6" {...S} /></>,
        run: <><circle cx="14" cy="5" r="2" {...S} /><path d="M13 8l-3 4 3 2v6M10 12l-4 2M13 14l4 2" {...S} /></>,
        bike: <><circle cx="7" cy="16" r="3.4" {...S} /><circle cx="18" cy="16" r="3.4" {...S} /><path d="M7 16l4-7h4l3 7M11 9h5" {...S} /></>,
        rower: <><path d="M4 15h12l4-4M8 15V9M6 9h5" {...S} /><circle cx="16" cy="8" r="1.8" {...S} /></>,
        elliptical: <><ellipse cx="12" cy="14" rx="7" ry="4" {...S} /><path d="M12 10V4M9 4h6" {...S} /></>,
        stairs: <><path d="M4 19h4v-4h4v-4h4V7h4" {...S} /></>,
        rope: <><path d="M5 6c3 8 11 8 14 0M5 6v3M19 6v3" {...S} /><circle cx="12" cy="17" r="2" {...S} /></>,
        outdoor: <><path d="M4 19l5-9 3 5 3-7 5 11z" {...S} /></>,
        other: <><circle cx="12" cy="12" r="7" {...S} /></>,
        bell: <><path d="M6.5 10a5.5 5.5 0 0111 0c0 4 1.5 5.5 1.5 5.5H5S6.5 14 6.5 10z" {...S} /><path d="M10 19a2.2 2.2 0 004 0" {...S} /></>,
        bolt: <><path d="M13.5 3L6 13.2h4.6L9.8 21l7.6-10.3h-4.6z" {...S} /></>,
        dumbbell: <><path d="M4 9.5v5M7 7.5v9M17 7.5v9M20 9.5v5M7 12h10" {...S} /></>,
        chevron: <><path d="M9.5 5.5L16 12l-6.5 6.5" {...S} /></>,
        chevronDown: <><path d="M5.5 9.5L12 16l6.5-6.5" {...S} /></>,
        arrowUp: <><path d="M12 19V5M6.5 10.5L12 5l5.5 5.5" {...S} /></>,
        spark: <><path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z" {...S} /></>,
    };
    return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{paths[name] || paths.other}</svg>;
}

export function Sheet({ open, onClose, title, subtitle, children }: { open: boolean; onClose: () => void; title: string; subtitle?: string; children: React.ReactNode }) {
    if (!open) return null;
    return <div className="ld-sheet-wrap" role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" className="ld-sheet-scrim" aria-label="close" onClick={onClose} />
        <div className="ld-sheet">
            <div className="ld-sheet-head">
                <div className="ld-sheet-titles">
                    <div className="ld-sheet-title">{title}</div>
                    {subtitle ? <div className="ld-sheet-sub">{subtitle}</div> : null}
                </div>
                <Btn size="sm" onClick={onClose} ariaLabel="close">×</Btn>
            </div>
            <div className="ld-sheet-body">{children}</div>
        </div>
    </div>;
}

export function NavBar({ items, current, onGo, label }: {
    items: { id: string; label: string; icon: string }[]; current: string; onGo: (id: string) => void; label: string;
}) {
    return <nav className="ld-nav" aria-label={label}>
        {items.map((it) => (
            <button key={it.id} type="button" onClick={() => onGo(it.id)} aria-current={current === it.id ? 'page' : undefined}
                className={`ld-nav-b${current === it.id ? ' is-on' : ''}`}>
                <span className="ld-nav-i"><Icon name={it.icon} size={22} /></span>
                <span className="ld-nav-l">{it.label}</span>
            </button>
        ))}
    </nav>;
}

/* ---------------------------------------------------------------------------
   Glacier Blue primitives. Same file as the older ones so a screen that still
   uses Card/Btn inherits the token layer without an import change; the new
   components are what the restyled screens compose.
   ------------------------------------------------------------------------- */

export type WeekDay = { key: string; label?: string; done: boolean; today: boolean };

/** Seven day circles: filled when something was logged, ringed for today. The
 *  reference draws the circles on their own and the count underneath, so the
 *  label is optional and the note carries the number. */
export function WeekStrip({ title, meta, days, note }: { title: string; meta?: React.ReactNode; days: WeekDay[]; note?: string }) {
    return <section className="gb-card gb-weekcard">
        <div className="gb-card-h">
            <div className="gb-card-t">{title}</div>
            {meta ? <div className="gb-card-m">{meta}</div> : null}
        </div>
        <div className="gb-week">
            {days.map((d) => <div key={d.key} className="gb-week-col">
                {d.label ? <div className="gb-week-d">{d.label}</div> : null}
                <span className={`gb-dot${d.done ? ' is-done' : ''}${d.today ? ' is-today' : ''}`}>
                    {d.done ? <Icon name="check" size={15} /> : null}
                </span>
            </div>)}
        </div>
        {note ? <div className="gb-week-note">{note}</div> : null}
    </section>;
}

/** One number, its unit, and what it counts. */
export function MetricCard({ icon, value, unit, label }: { icon: string; value: React.ReactNode; unit?: string; label: string }) {
    return <div className="gb-metric">
        <span className="gb-metric-i"><Icon name={icon} size={18} /></span>
        <div className="gb-metric-v"><span>{value}</span>{unit ? <span className="gb-metric-u">{unit}</span> : null}</div>
        <div className="gb-metric-l">{label}</div>
    </div>;
}

/** The line the volume chart draws, with its own area fill. Values are the
 *  caller's; this component only shapes them. */
export function Trend({ points, labels }: { points: number[]; labels: string[] }) {
    const gid = React.useId().replace(/:/g, '');
    const w = 320;
    const h = 116;
    const top = 8;
    const bottom = 8;
    const max = Math.max(1, ...points);
    const span = max;
    const x = (i: number) => (points.length <= 1 ? 0 : (i / (points.length - 1)) * w);
    const y = (v: number) => h - bottom - (v / span) * (h - top - bottom);
    const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' ');
    const fmt = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
    return <div className="gb-chart">
        <div className="gb-chart-row">
            <div className="gb-chart-y" aria-hidden="true">
                <span>{fmt(max)}</span><span>{fmt(max / 2)}</span><span>0</span>
            </div>
            <svg className="gb-chart-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={labels.join(', ')}>
                <defs>
                    <linearGradient id={`gbarea${gid}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--ld-accent)" stopOpacity="0.26" />
                        <stop offset="100%" stopColor="var(--ld-accent)" stopOpacity="0" />
                    </linearGradient>
                </defs>
                <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#gbarea${gid})`} />
                <path d={line} fill="none" stroke="var(--ld-accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p)} r="3.4" fill="#fff" stroke="var(--ld-accent)" strokeWidth="2" />)}
            </svg>
        </div>
        <div className="gb-chart-x">{labels.map((l, i) => <span key={i}>{l}</span>)}</div>
    </div>;
}

/** Empty state for a chart or a list: says what is missing, in one line. */
export function EmptyNote({ title, hint }: { title: string; hint?: string }) {
    return <div className="gb-empty">
        <div className="gb-empty-h">{title}</div>
        {hint ? <div>{hint}</div> : null}
    </div>;
}

/** A header action with an optional unread dot. */
export function IconBtn({ icon, label, onClick, dot }: { icon: string; label: string; onClick?: () => void; dot?: boolean }) {
    return <button type="button" aria-label={label} title={label} onClick={onClick}
        className={`ld-mast-settings${dot ? ' gb-bell' : ''}`}>
        <Icon name={icon} size={20} />
        {dot ? <span className="gb-bell-dot" aria-hidden="true" /> : null}
    </button>;
}

/* ---------------------------------------------------------------------------
   Glacier Blue, second pass. Tonight's reference fixes the shapes: a light
   card for the session with the photo on a calm panel, one pill for a value
   under the thumb, and a ring for a countdown. Everything here reads a token
   from theme.css; none of it invents a colour or a radius.
   ------------------------------------------------------------------------- */

/** The page title. One strong line, and one quiet line under it when the screen
 *  has something true to say there. A back control is the shell's, not a tab's. */
export function PageTitle({ title, sub, backLabel, onBack }: { title: string; sub?: string; backLabel?: string; onBack?: () => void }) {
    return <header className="gb-page">
        {onBack ? <button type="button" className="gb-back" onClick={onBack} aria-label={backLabel || title}>
            <Icon name="chevron" size={18} />
        </button> : null}
        <div className="gb-page-txt">
            <h1 className="gb-page-t">{title}</h1>
            {sub ? <div className="gb-page-s">{sub}</div> : null}
        </div>
    </header>;
}

/** The one card a destination leads with: what the session is, how long it
 *  takes, and the single press that starts or continues it. The photo sits on a
 *  calm panel so the card stays light and the words keep their contrast. */
export function SessionCard({ kicker, title, meta, action, live }: {
    kicker?: string; title: string; meta?: React.ReactNode;
    /* No picture on this card. The exercise plates the app carries are cropped
       at the source (0130, the goblet squat, is a torso with no head or legs),
       and a drawing that is not the movement reads as carelessness; the name
       and the numbers are the honest content until there is art worth showing. */
    action?: React.ReactNode; live?: boolean;
}) {
    return <section className={`gb-session no-art${live ? ' is-live' : ''}`}>
        <div className="gb-session-txt">
            {kicker ? <div className="gb-session-k">
                {live ? <span className="gb-live" aria-hidden="true" /> : null}
                <span>{kicker}</span>
            </div> : null}
            <h2 className="gb-session-t">{title}</h2>
            {meta ? <div className="gb-session-m">{meta}</div> : null}
            {action ? <div className="gb-session-a">{action}</div> : null}
        </div>

    </section>;
}

/** The one primary press of a state: a pill on the accent gradient. Its quiet
 *  sibling carries the second action on the same card without competing. */
export function Cta({ children, onClick, quiet, disabled, ariaLabel }: {
    children: React.ReactNode; onClick?: () => void; quiet?: boolean; disabled?: boolean; ariaLabel?: string;
}) {
    return <button type="button" aria-label={ariaLabel} disabled={disabled} onClick={onClick}
        className={quiet ? 'gb-cta-quiet' : 'gb-cta'}>{children}</button>;
}

/** A countdown, or the number a set is about. Latin digits, isolated so a
 *  right-to-left line cannot reorder them. */
export function Clock({ value, label, size = 'lg' }: { value: string; label?: string; size?: 'lg' | 'md' }) {
    return <div className={`gb-clock is-${size}`}>
        <div className="gb-clock-v" dir="ltr">{value}</div>
        {label ? <div className="gb-clock-l">{label}</div> : null}
    </div>;
}

/** The ring a countdown sits in. `progress` runs 0 to 1, clockwise from the top. */
export function Ring({ progress, children, size = 236, stroke = 14 }: {
    progress: number; children?: React.ReactNode; size?: number; stroke?: number;
}) {
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const share = Math.max(0, Math.min(1, progress));
    return <div className="gb-ring" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
            <circle className="gb-ring-track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
            <circle className="gb-ring-value" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke}
                strokeLinecap="round" strokeDasharray={`${(c * share).toFixed(2)} ${c.toFixed(2)}`}
                transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </svg>
        {children ? <div className="gb-ring-in">{children}</div> : null}
    </div>;
}

/** A value that opens a picker: weight, reps, a duration. The whole pill is the
 *  target, and the chevron says it opens something. */
export function ValuePill({ value, unit, onClick, ariaLabel, disabled }: {
    value: React.ReactNode; unit?: string; onClick?: () => void; ariaLabel: string; disabled?: boolean;
}) {
    return <button type="button" className="gb-value" onClick={onClick} disabled={disabled} aria-label={ariaLabel}>
        <span className="gb-value-v" dir="ltr">{value}</span>
        {unit ? <span className="gb-value-u">{unit}</span> : null}
        <Icon name="chevronDown" size={16} />
    </button>;
}

/** A row inside a group: an icon, what it is, and where it goes. */
export function Row({ icon, title, meta, value, onClick, staticRow }: {
    icon?: string; title: string; meta?: string; value?: React.ReactNode; onClick?: () => void; staticRow?: boolean;
}) {
    const inner = <>
        {icon ? <span className="gb-row-i"><Icon name={icon} size={19} /></span> : null}
        <span className="gb-row-txt">
            <span className="gb-row-t">{title}</span>
            {meta ? <span className="gb-row-m">{meta}</span> : null}
        </span>
        {value ? <span className="gb-row-v">{value}</span> : null}
        {onClick ? <span className="gb-chev"><Icon name="chevron" size={16} /></span> : null}
    </>;
    if (staticRow || !onClick) return <div className="gb-row is-static">{inner}</div>;
    return <button type="button" className="gb-row" onClick={onClick}>{inner}</button>;
}

/** Rows on one surface: a hairline between them, nothing else. */
export function Group({ title, children, action }: { title?: string; children: React.ReactNode; action?: React.ReactNode }) {
    return <section className="gb-group">
        {title || action ? <div className="gb-group-h">
            {title ? <span className="gb-group-t">{title}</span> : null}
            {action}
        </div> : null}
        {children}
    </section>;
}
