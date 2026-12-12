/* Small building blocks shared by the nutrition screens.
 *
 * Everything here is presentation: a bidi-safe number, a sheet with focus
 * handling, a labelled field, a toast that announces itself. No arithmetic. */
import React, { useEffect, useId, useRef } from 'react';
import type { Lang } from '../../../lib/types';
import type { NutrientUnit, MeasureUnit } from '../contracts';
import { latin, unitLabel } from './format';
import { nt } from './i18n';

/** A number with its unit, kept in its own bidi island so Arabic text around it
 *  cannot reorder the digits, the thousands separator or the unit. */
export function Amount({ lang, value, unit, decimals = 0, prefix, className = '' }: {
    lang: Lang; value: number | null; unit?: NutrientUnit | MeasureUnit; decimals?: number;
    prefix?: string; className?: string;
}) {
    if (value === null || !Number.isFinite(value)) {
        return <span className={`ld-nt-amt is-unknown ${className}`}>
            <span aria-hidden="true">—</span>
            <span className="ld-nt-sr">{nt(lang, 'noValueRecorded')}</span>
        </span>;
    }
    return <span className={`ld-nt-amt ${className}`}>
        {prefix ? <span className="ld-nt-affix">{prefix}</span> : null}
        <bdi className="ld-nt-num">{latin(value, decimals)}</bdi>
        {unit ? <span className="ld-nt-unit">{unitLabel(lang, unit)}</span> : null}
    </span>;
}

/** A sheet that behaves like a dialog: modal, labelled, Escape closes, focus goes
 *  in on open and back to where it came from on close. */
export function Sheet({ open, onClose, title, subtitle, closeLabel, children, footer }: {
    open: boolean; onClose: () => void; title: string; subtitle?: string; closeLabel: string;
    children: React.ReactNode; footer?: React.ReactNode;
}) {
    const panel = useRef<HTMLDivElement | null>(null);
    const restoreTo = useRef<HTMLElement | null>(null);
    const titleId = useId();

    useEffect(() => {
        if (!open) return;
        restoreTo.current = (document.activeElement as HTMLElement) || null;
        const el = panel.current;
        const focusables = () => Array.from(el ? el.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) : []).filter((n) => n.offsetParent !== null);
        const first = focusables()[0];
        if (first) first.focus();

        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
            if (e.key !== 'Tab') return;
            const items = focusables();
            if (!items.length) return;
            const head = items[0];
            const tail = items[items.length - 1];
            if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus(); }
            if (e.shiftKey && document.activeElement === head) { e.preventDefault(); tail.focus(); }
        };
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('keydown', onKey, true);
            restoreTo.current?.focus?.();
        };
    }, [open, onClose]);

    if (!open) return null;
    return <div className="ld-sheet-wrap" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button type="button" className="ld-sheet-scrim" aria-label={closeLabel} onClick={onClose} />
        <div className="ld-sheet ld-nt-sheet" ref={panel}>
            <div className="ld-sheet-head">
                <div className="ld-sheet-titles">
                    <div className="ld-sheet-title" id={titleId}>{title}</div>
                    {subtitle ? <div className="ld-sheet-sub">{subtitle}</div> : null}
                </div>
                <button type="button" className="ld-nt-close" aria-label={closeLabel} onClick={onClose}>×</button>
            </div>
            <div className="ld-sheet-body">{children}</div>
            {footer ? <div className="ld-nt-sheet-foot">{footer}</div> : null}
        </div>
    </div>;
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: React.ReactNode; htmlFor?: string }) {
    return <label className="ld-nt-field" htmlFor={htmlFor}>
        <span className="ld-nt-field-l">{label}</span>
        {children}
        {hint ? <span className="ld-nt-field-h">{hint}</span> : null}
    </label>;
}

/** A quiet tag: preparation, value status, brand. */
export function Tag({ children, tone }: { children: React.ReactNode; tone?: 'accent' | 'quiet' | 'warn' }) {
    return <span className={`ld-nt-tag${tone ? ` is-${tone}` : ''}`}>{children}</span>;
}

/** A message that announces itself to a screen reader without stealing focus. */
export function Toast({ text, actionLabel, onAction, onDismiss }: {
    text: string | null; actionLabel?: string; onAction?: () => void; onDismiss?: () => void;
}) {
    if (!text) return null;
    return <div className="ld-nt-toast" role="status" aria-live="polite">
        <span className="ld-nt-toast-t">{text}</span>
        {actionLabel && onAction ? <button type="button" className="ld-nt-toast-b" onClick={onAction}>{actionLabel}</button> : null}
        {onDismiss ? <button type="button" className="ld-nt-toast-x" aria-label="close" onClick={onDismiss}>×</button> : null}
    </div>;
}

/** Honest failure block: what failed, that nothing changed, and a retry. */
export function Failure({ title, hint, retryLabel, onRetry }: { title: string; hint: string; retryLabel: string; onRetry?: () => void }) {
    return <div className="ld-nt-fail" role="alert">
        <div className="ld-nt-fail-h">{title}</div>
        <p className="ld-note-fine">{hint}</p>
        {onRetry ? <button type="button" className="ld-btn ld-btn-ghost ld-btn-sm" onClick={onRetry}>{retryLabel}</button> : null}
    </div>;
}

/** The day's calorie ring: the primary number sits in the middle of it.
 *
 *  Decorative geometry only. The ratio arrives computed by path B and the number
 *  inside is a child, so nothing here does nutrition arithmetic. `ratio` is null
 *  when there is no target: the ring then shows its empty track and the screen
 *  says in words that a target would turn it into a countdown. */
export function CalorieRing({ ratio, over, children }: {
    ratio: number | null; over?: boolean; children: React.ReactNode;
}) {
    const size = 208;
    const r = 88;
    const sw = 15;
    const c = 2 * Math.PI * r;
    const share = ratio === null ? 0 : Math.max(0, Math.min(1, ratio));
    const gradient = useId().replace(/:/g, '');
    return <div className="ld-nt-ring">
        <svg className="ld-nt-ring-svg" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
            <defs>
                <linearGradient id={`ring-${gradient}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#29D9EC" />
                    <stop offset="1" stopColor="#087BFF" />
                </linearGradient>
            </defs>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ld-surface-3)" strokeWidth={sw} />
            {share > 0 ? <circle cx={size / 2} cy={size / 2} r={r} fill="none"
                stroke={over ? 'var(--ld-warn)' : `url(#ring-${gradient})`} strokeWidth={sw} strokeLinecap="round"
                strokeDasharray={`${c * share} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} /> : null}
        </svg>
        <div className="ld-nt-ring-mid">{children}</div>
    </div>;
}

/** Progress toward the calorie target. Decorative: the numbers are in the text. */
export function TargetBar({ ratio, over }: { ratio: number; over: boolean }) {
    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    return <div className={`ld-nt-bar${over ? ' is-over' : ''}`} aria-hidden="true">
        <div className="ld-nt-bar-fill" style={{ width: `${pct}%` }} />
    </div>;
}
