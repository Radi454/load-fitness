/* The weight and reps pickers.
 *
 * One sheet, two shapes: a grid of the numbers people actually use, a custom
 * value, and, for a weight on a movement that allows it, bodyweight. A custom
 * weight may be fractional (17.5 is a weight); a custom rep count is a whole
 * number. Both are checked here before they reach the draft. */
import { useState } from 'react';
import { Btn, Sheet } from '../../../ui';
import { gt } from './i18n';
import { validReps, validWeight } from './gym';
import type { Lang } from '../../../lib/types';

export function PickSheet({ open, lang, title, values, value, integer, unitLabel, allowBodyweight, bodyweight, onPick, onBodyweight, onClose }: {
    open: boolean;
    lang: Lang;
    title: string;
    values: number[];
    value: number | null;
    /** Reps are whole numbers; a weight may be fractional. */
    integer?: boolean;
    unitLabel?: string;
    allowBodyweight?: boolean;
    bodyweight?: boolean;
    onPick: (n: number) => void;
    onBodyweight?: () => void;
    onClose: () => void;
}) {
    const [custom, setCustom] = useState('');
    const [bad, setBad] = useState(false);

    /* A rep count is a whole number, so a fraction must never become one by
       rounding, and it must never become a bigger number by dropping the dot.
       A typed dot is refused at the keystroke; a pasted or filled fraction is
       held as an invalid entry with the confirm disabled, and the draft is left
       exactly as it was. */
    const fraction = integer && /[.,]/.test(custom);
    const invalid = bad || fraction || (integer && /[^0-9]/.test(custom));
    const reason = fraction ? gt(lang, 'wholeReps') : gt(lang, 'badNumber');

    const submit = () => {
        if (invalid) return;
        const n = integer ? validReps(parseFloat(custom)) : validWeight(parseFloat(custom.replace(',', '.')));
        if (n === null) { setBad(true); return; }
        setBad(false);
        setCustom('');
        onPick(n);
        onClose();
    };

    return <Sheet open={open} onClose={onClose} title={title}>
        {allowBodyweight ? <button type="button" onClick={() => { onBodyweight?.(); onClose(); }}
            aria-pressed={!!bodyweight} aria-label={gt(lang, 'bodyweight')}
            className={`ld-gm-bw${bodyweight ? ' is-on' : ''}`}>
            <span className="ld-gm-bw-t">{gt(lang, 'bodyweight')}</span>
            <span className="ld-gm-bw-s" aria-hidden="true">{gt(lang, 'bodyweightHint')}</span>
        </button> : null}
        <div className="ld-gm-gridlabel">{gt(lang, 'common')}</div>
        <div className="ld-gm-grid" role="group" aria-label={title}>
            {values.map((n) => <button key={n} type="button" onClick={() => { onPick(n); onClose(); }}
                aria-pressed={!bodyweight && value === n}
                className={`ld-gm-num${!bodyweight && value === n ? ' is-on' : ''}`} dir="ltr">
                {n}{unitLabel ? <span className="ld-gm-num-u">{unitLabel}</span> : null}
            </button>)}
        </div>
        <div className="ld-gm-custom">
            {/* A control, not a caption: it has the name the suite and a screen
                reader both look for, and pressing it puts the cursor in the field. */}
            <button type="button" className="ld-gm-custom-l" onClick={() => {
                const field = document.getElementById('ld-gm-custom-in') as HTMLInputElement | null;
                field?.focus();
            }}>{gt(lang, integer ? 'customReps' : 'customWeight')}</button>
            <div className="ld-gm-custom-row">
                <input id="ld-gm-custom-in" data-gym="custom-input" className="ld-input ld-gm-custom-in" type="text"
                    inputMode={integer ? 'numeric' : 'decimal'} dir="ltr" value={custom}
                    placeholder={integer ? '8' : '17.5'}
                    aria-invalid={invalid || undefined}
                    aria-label={gt(lang, integer ? 'customReps' : 'customWeight')}
                    onChange={(e) => { setCustom(e.target.value); setBad(false); }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); submit(); return; }
                        if (integer && (e.key === '.' || e.key === ',')) e.preventDefault();
                    }} />
                <Btn onClick={submit} disabled={!custom.trim() || invalid}>{gt(lang, 'done')}</Btn>
            </div>
            {invalid ? <p className="ld-gm-bad" role="alert">{reason}</p> : null}
        </div>
    </Sheet>;
}
