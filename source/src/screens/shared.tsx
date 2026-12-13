import { useEffect, useState } from 'react';
import { Btn, Figure, GridFigure, Sheet } from '../ui';
import type { EquipId, Exercise, GroupId, Lang, Level } from '../lib/types';
import { MUSCLE_LABEL } from '../lib/types';
import { ART_NOTES, metaOf } from '../data/extra';
import { EX_BY_ID } from '../data/exercises';
import { clipOf, gridOf } from '../data/gym-bro';
import { fmtRest } from '../lib/logic';
import type { T } from '../App';

export function useTick(ms = 500) {
    const [, set] = useState(0);
    useEffect(() => {
        const id = window.setInterval(() => set((n) => n + 1), ms);
        const onVis = () => set((n) => n + 1);
        document.addEventListener('visibilitychange', onVis);
        window.addEventListener('focus', onVis);
        return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); };
    }, [ms]);
}

/* The name of a session, taken from the exercises it actually holds: four or
 * more muscle groups is a full body, anything less is named by its groups. اليوم
 * and خططي both call this, so the same workout cannot be called two things. */
export function sessionName(entries: { exId: string }[], lang: Lang): string {
    const groups = entries.map((e) => (EX_BY_ID[e.exId] ? EX_BY_ID[e.exId].group : 'core'));
    const uniq = groups.filter((g, i) => groups.indexOf(g) === i);
    if (uniq.length >= 4) return lang === 'ar' ? 'جسم كامل' : 'Full body';
    return uniq.map((g) => gLabel(g as GroupId, lang)).join(lang === 'ar' ? ' و' : ' & ');
}

export const GROUP_LABEL: Record<GroupId, { en: string; ar: string }> = {
    chest: { en: 'Chest', ar: 'الصدر' }, back: { en: 'Back', ar: 'الظهر' }, shoulders: { en: 'Shoulders', ar: 'الكتف' },
    biceps: { en: 'Biceps', ar: 'البايسبس' }, triceps: { en: 'Triceps', ar: 'الترايسبس' }, quads: { en: 'Quads', ar: 'الفخذ الأمامي' },
    hams: { en: 'Hamstrings', ar: 'الفخذ الخلفي' }, glutes: { en: 'Glutes', ar: 'المؤخرة' }, calves: { en: 'Calves', ar: 'السمانة' },
    forearms: { en: 'Forearms', ar: 'الساعد' }, core: { en: 'Core', ar: 'البطن' }, cardio: { en: 'Cardio', ar: 'الكارديو' },
};
export function gLabel(g: GroupId, lang: Lang) { return lang === 'ar' ? GROUP_LABEL[g].ar : GROUP_LABEL[g].en; }

export const EQ_LABEL: Record<string, { en: string; ar: string }> = {
    barbell: { en: 'Barbell', ar: 'بار' }, dumbbell: { en: 'Dumbbell', ar: 'دمبل' }, bench: { en: 'Bench', ar: 'بنش' },
    machine: { en: 'Machine', ar: 'جهاز' }, cable: { en: 'Cable', ar: 'كيبل' }, 'pullup-bar': { en: 'Pull-up bar', ar: 'عقلة' },
    kettlebell: { en: 'Kettlebell', ar: 'كيتل بل' }, band: { en: 'Band', ar: 'حبل مقاومة' },
    bodyweight: { en: 'Body weight', ar: 'وزن الجسم' },
};
export function eqLabel(id: EquipId, lang: Lang) { return EQ_LABEL[id] ? (lang === 'ar' ? EQ_LABEL[id].ar : EQ_LABEL[id].en) : id; }

export const LV_LABEL: Record<string, { en: string; ar: string }> = {
    beginner: { en: 'Beginner', ar: 'مبتدئ' }, intermediate: { en: 'Intermediate', ar: 'متوسط' }, advanced: { en: 'Advanced', ar: 'متقدم' },
};
export function lvLabel(l: Level, lang: Lang) { return lang === 'ar' ? LV_LABEL[l].ar : LV_LABEL[l].en; }

export const NEED_LABEL: Record<string, { en: string; ar: string }> = {
    barbell: { en: 'barbell', ar: 'بار' }, dumbbell: { en: 'dumbbells', ar: 'دمبل' }, bench: { en: 'bench', ar: 'بنش' },
    'incline-bench': { en: 'incline bench', ar: 'بنش قابل للميل' }, machine: { en: 'machine', ar: 'جهاز' },
    cable: { en: 'cable station', ar: 'جهاز كيبل' }, 'pullup-bar': { en: 'pull-up bar', ar: 'بار عقلة' },
    kettlebell: { en: 'kettlebell', ar: 'كيتل بل' }, band: { en: 'band', ar: 'حبل مقاومة' },
    surface: { en: 'a raised stable surface', ar: 'سطح مرتفع ثابت' },
};

export function ExerciseCard({ ex, lang, t, onOpen }: { ex: Exercise; lang: Lang; t: T; onOpen: () => void }) {
    const tone = ex.tier === 1 ? 'tierA' : ex.tier === 2 ? 'tierB' : 'tierC';
    return <button type="button" className="ld-excard" onClick={onOpen} aria-label={ex.name[lang]}>
        <div className="ld-excard-fig"><Figure ex={ex} height={96} playing={false} /></div>
        <div className="ld-excard-body">
            <div className="ld-excard-name">{ex.name[lang]}</div>
            <div className="ld-excard-meta">
                <span>{gLabel(ex.group, lang)}</span><span className="ld-dot" />
                <span>{eqLabel(ex.eq, lang)}</span><span className="ld-dot" />
                <span>{lvLabel(ex.level, lang)}</span>
            </div>
            <div className="ld-excard-tags">
                <span className={`ld-tag ld-tag-${ex.tier}`}>{t(tone)}</span>
                {/* A Batch-01 poster is a draft, and the card says so: the same
                    poster sitting next to approved art must not read as approved. */}
                {clipOf(ex.id) ? <span className="ld-tag-quiet gb-tag-draft">{t('draftBadge')}</span> : null}
                {/* The range is Latin digits and stays isolated, the word after it is
                    the screen's own language: the card is the same card the workout
                    overview draws, so it must not say "reps" on an Arabic screen. */}
                <span className="ld-tag-quiet"><span dir="ltr">{ex.reps[0]}-{ex.reps[1]}</span> {ex.unit === 'sec' ? t('secShort') : t('repsWord')}</span>
            </div>
        </div>
    </button>;
}

export function ExerciseSheet({ ex, lang, t, onClose, onAdd, added }: {
    ex: Exercise | null; lang: Lang; t: T; onClose: () => void; onAdd?: () => void; added?: boolean;
}) {
    if (!ex) return null;
    const meta = metaOf(ex);
    const note = ART_NOTES[ex.id];
    const grid = gridOf(ex.id);
    return <Sheet open onClose={onClose} title={ex.name[lang]}>
        <div className="ld-fig-hero">
            {grid || clipOf(ex.id) ? <span className="gb-draft-badge">{t('draftBadge')}</span> : null}
            {grid ? <GridFigure grid={grid} full /> : <Figure ex={ex} height={200} />}
        </div>
        {grid || clipOf(ex.id) ? <p className="ld-note-fine">{t('draftMediaCredit')}</p> : null}
        <div className="ld-excard-meta ld-sheet-meta">
            <span>{gLabel(ex.group, lang)}</span><span className="ld-dot" />
            <span>{eqLabel(ex.eq, lang)}</span><span className="ld-dot" />
            <span>{lvLabel(ex.level, lang)}</span>
        </div>
        <div className="ld-kv">
            <div><span>{t('primary')}</span><b>{ex.primary.map((m) => (MUSCLE_LABEL[m] ? MUSCLE_LABEL[m][lang] : m)).join(lang === 'ar' ? '، ' : ', ')}</b></div>
            {ex.secondary.length ? <div><span>{t('secondary')}</span><b>{ex.secondary.map((m) => (MUSCLE_LABEL[m] ? MUSCLE_LABEL[m][lang] : m)).join(lang === 'ar' ? '، ' : ', ')}</b></div> : null}
            <div><span>{t('repRange')}</span><b><span dir="ltr">{ex.reps[0]}-{ex.reps[1]}</span> {ex.unit === 'sec' ? t('secShort') : ''}</b></div>
            <div><span>{t('rest')}</span><b>{fmtRest(ex.rest, lang)}</b></div>
            {meta.needs.length ? <div><span>{t('needsLabel')}</span><b>{meta.needs.map((n) => (lang === 'ar' ? NEED_LABEL[n].ar : NEED_LABEL[n].en)).join(lang === 'ar' ? '، ' : ', ')}</b></div> : null}
            {meta.perSide ? <div><span>{t('repsWord')}</span><b>{lang === 'ar' ? (ex.group === 'quads' ? t('perLeg') : t('perArm')) : (ex.group === 'quads' ? t('perLeg') : t('perArm'))}</b></div> : null}
        </div>
        <div className="ld-note">
            <div className="ld-note-h">{t('priority')} · {t(ex.tier === 1 ? 'tierA' : ex.tier === 2 ? 'tierB' : 'tierC')}</div>
            <p>{ex.why[lang]}</p>
            <p className="ld-note-fine">{t('priorityNote')}</p>
        </div>
        <h3 className="ld-h3">{t('execution')}</h3>
        <ol className="ld-ol">{ex.steps[lang].map((s, i) => <li key={i}>{s}</li>)}</ol>
        <h3 className="ld-h3">{t('mistakes')}</h3>
        <ul className="ld-ul">{ex.mistakes[lang].map((s, i) => <li key={i}>{s}</li>)}</ul>
        {note ? <p className="ld-note-fine"><b>{t('artNoteLabel')}: </b>{note[lang]}</p> : null}
        {onAdd ? <Btn variant={added ? 'ghost' : 'primary'} size="lg" full onClick={onAdd}>{added ? t('added') : t('addToSession')}</Btn> : null}
    </Sheet>;
}
