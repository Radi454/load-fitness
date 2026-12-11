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

    const submit = () => {
        const n = integer ? validReps(parseFloat(custom.replace(',', '.'))) : validWeight(parseFloat(custom.replace(',', '.')));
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
                    aria-label={gt(lang, integer ? 'customReps' : 'customWeight')}
                    onChange={(e) => { setCustom(e.target.value); setBad(false); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }} />
                <Btn onClick={submit} disabled={!custom.trim()}>{gt(lang, 'done')}</Btn>
            </div>
            {bad ? <p className="ld-gm-bad" role="alert">{gt(lang, 'badNumber')}</p> : null}
        </div>
    </Sheet>;
}
