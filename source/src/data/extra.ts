import type { EquipId, ExMeta, Exercise, NeedId, Pattern } from '../lib/types';

// Equipment an exercise needs, the movement pattern it fills, and the words people
// actually type when they search for it (Arabic gym language and English).
// Entries not listed here fall back to deriveMeta() below.

const M: Record<string, Partial<ExMeta> & { needs?: NeedId[] }> = {
    'bench-press': { needs: ['barbell', 'bench'], pattern: 'hpush', syn: ['بنش', 'بنش برس', 'بار بنش', 'bench', 'bp', 'كبس', 'بنش بالبار'] },
    'dumbbell-bench': { needs: ['dumbbell', 'bench'], pattern: 'hpush', syn: ['بنش دمبل', 'بنش مستوي', 'dumbbell press'] },
    'incline-barbell-press': { needs: ['barbell', 'incline-bench'], pattern: 'hpush', syn: ['بنش مايل', 'بنش عالي', 'incline'] },
    'dumbbell-fly': { needs: ['dumbbell', 'bench'], pattern: 'hpush', syn: ['فلاي', 'تفتيح', 'fly'] },
    'cable-crossover': { needs: ['cable'], pattern: 'hpush', syn: ['كروس', 'تفتيح كيبل', 'crossover'] },
    'chest-dip': { needs: ['machine'], pattern: 'hpush', syn: ['متوازي', 'ديبس صدر', 'dip'] },
    'push-up': { needs: [], pattern: 'hpush', syn: ['ضغط', 'بوش أب', 'بوشاب', 'push up'] },
    'incline-dumbbell-press': { needs: ['dumbbell', 'incline-bench'], pattern: 'hpush', syn: ['بنش عالي دامبل', 'بنش مايل دمبل', 'انكلاين دمبل', 'incline dumbbell'] },
    'pec-deck': { needs: ['machine'], pattern: 'hpush', syn: ['تفتيح جهاز', 'فراشة صدر', 'بيك ديك', 'pec deck', 'machine fly'] },
    'incline-push-up': { needs: ['surface'], pattern: 'hpush', syn: ['ضغط مائل', 'بوش أب مائل', 'incline push up'] },
    'pull-up': { needs: ['pullup-bar'], pattern: 'vpull', syn: ['عقلة', 'عقلة قبضة أمامية', 'pull up', 'بالب أوب', 'سحب لأعلى'] },
    'chin-up': { needs: ['pullup-bar'], pattern: 'vpull', syn: ['عقلة قبضة سفلية', 'chin up'] },
    'v-bar-pulldown': { needs: ['cable'], pattern: 'vpull', syn: ['سحب أمامي', 'سحب عالي V', 'lat pulldown'] },
    'underhand-pulldown': { needs: ['cable'], pattern: 'vpull', syn: ['سحب عالي قبضة سفلية', 'underhand pulldown'] },
    'lat-pulldown-overhand': { needs: ['cable'], pattern: 'vpull', syn: ['سحب عالي', 'سحب أمامي عريض', 'لات بول داون', 'lat pulldown', 'pulldown'] },
    'straight-arm-pulldown': { needs: ['cable'], pattern: 'vpull', syn: ['سحب بذراع مستقيمة', 'straight arm'] },
    'seated-cable-row': { needs: ['cable'], pattern: 'hpull', syn: ['سحب أرضي', 'تجديف كيبل', 'seated row'] },
    't-bar-row': { needs: ['barbell'], pattern: 'hpull', syn: ['تي بار', 't bar'] },
    'back-extension': { needs: ['machine'], pattern: 'hinge', syn: ['أسفل الظهر', 'back extension'] },
    'reverse-grip-row': { needs: ['barbell'], pattern: 'hpull', syn: ['سحب بقبضة سفلية', 'reverse row'] },
    'one-arm-dumbbell-row': { needs: ['dumbbell', 'bench'], pattern: 'hpull', syn: ['منشار', 'تجديف', 'رو دمبل', 'سحب بذراع', 'dumbbell row', 'one arm row'], perSide: true },
    'barbell-shoulder-press': { needs: ['barbell'], pattern: 'vpush', syn: ['كتف بار', 'برس كتف', 'shoulder press'] },
    'dumbbell-shoulder-press': { needs: ['dumbbell'], pattern: 'vpush', syn: ['كتف دمبل', 'برس كتف دمبل'] },
    'arnold-press': { needs: ['dumbbell'], pattern: 'vpush', syn: ['أرنولد', 'arnold'] },
    'lateral-raise': { needs: ['dumbbell'], pattern: 'shoulders', syn: ['رف جانبي', 'كتف جانبي', 'lateral'] },
    'front-raise': { needs: ['dumbbell'], pattern: 'shoulders', syn: ['رف أمامي', 'front raise'] },
    'rear-delt-raise': { needs: ['cable'], pattern: 'shoulders', syn: ['رف خلفي', 'كتف خلفي', 'rear delt'] },
    'upright-row': { needs: ['barbell'], pattern: 'shoulders', syn: ['سحب عمودي', 'upright row'] },
    'barbell-curl': { needs: ['barbell'], pattern: 'arms', syn: ['بايسبس بار', 'باي', 'curl'] },
    'dumbbell-curl': { needs: ['dumbbell'], pattern: 'arms', syn: ['بايسبس دمبل', 'باي', 'curl'] },
    'incline-curl': { needs: ['dumbbell', 'incline-bench'], pattern: 'arms', syn: ['بايسبس مايل', 'incline curl'] },
    'hammer-curl': { needs: ['dumbbell'], pattern: 'arms', syn: ['هامر', 'hammer'] },
    'preacher-curl': { needs: ['machine'], pattern: 'arms', syn: ['بريتشر', 'preacher'] },
    'cable-curl': { needs: ['cable'], pattern: 'arms', syn: ['بايسبس كيبل', 'cable curl'] },
    'triceps-pushdown': { needs: ['cable'], pattern: 'arms', syn: ['ترايسبس كيبل', 'بوش داون', 'pushdown'] },
    'lying-triceps-press': { needs: ['barbell', 'bench'], pattern: 'arms', syn: ['ترايسبس نائم', 'lying triceps'] },
    'overhead-triceps-extension': { needs: ['dumbbell'], pattern: 'arms', syn: ['ترايسبس فوق الرأس', 'overhead triceps'] },
    'rope-pushdown': { needs: ['cable'], pattern: 'arms', syn: ['ترايسبس حبل', 'rope pushdown'] },
    'close-grip-bench': { needs: ['barbell', 'bench'], pattern: 'arms', syn: ['بنش ضيق', 'close grip'] },
    'bench-dip': { needs: ['bench'], pattern: 'arms', syn: ['ديبس بنش', 'bench dip'] },
    'barbell-squat': { needs: ['barbell'], pattern: 'squat', syn: ['سكوات', 'قرفصاء', 'squat'] },
    'front-squat': { needs: ['barbell'], pattern: 'squat', syn: ['سكوات أمامي', 'front squat'] },
    'leg-press': { needs: ['machine'], pattern: 'squat', syn: ['ليج برس', 'دفع بالأرجل', 'leg press'] },
    'hack-squat': { needs: ['machine'], pattern: 'squat', syn: ['هاك سكوات', 'hack squat'] },
    'barbell-lunge': { needs: ['barbell'], pattern: 'lunge', syn: ['لانجز', 'طعن', 'lunge'] },
    'dumbbell-lunge': { needs: ['dumbbell'], pattern: 'lunge', syn: ['لانجز دمبل', 'lunge'] },
    'leg-extension': { needs: ['machine'], pattern: 'squat', syn: ['ليج إكستنشن', 'فرد الرجل', 'leg extension'] },
    'barbell-step-up': { needs: ['barbell', 'bench'], pattern: 'lunge', syn: ['ستيب أب', 'step up'] },
    'wide-squat': { needs: ['barbell'], pattern: 'squat', syn: ['سكوات عريض', 'wide squat'] },
    'walking-lunge': { needs: ['dumbbell'], pattern: 'lunge', syn: ['لانجز متحرك', 'walking lunge'] },
    'step-up-dumbbell': { needs: ['dumbbell', 'bench'], pattern: 'lunge', syn: ['ستيب أب دمبل', 'step up'] },
    'sumo-squat': { needs: ['dumbbell'], pattern: 'squat', syn: ['سومو', 'sumo'] },
    'barbell-hip-thrust': { needs: ['barbell', 'bench'], pattern: 'hinge', syn: ['هيب ثرست', 'دفع الحوض', 'hip thrust'] },
    'bulgarian-split-squat': { needs: ['dumbbell', 'bench'], pattern: 'lunge', syn: ['بلغاري', 'سكوات بلغاري', 'سبليت سكوات', 'bulgarian', 'split squat'], perSide: true },
    'bodyweight-squat': { needs: [], pattern: 'squat', syn: ['قرفصاء', 'سكوات بدون وزن', 'سكوات وزن الجسم', 'air squat', 'bodyweight squat'] },
    'goblet-squat': { needs: ['dumbbell'], pattern: 'squat', syn: ['جوبلت', 'سكوات بكيتل', 'قرفصاء بدمبل', 'goblet'] },
    'romanian-deadlift': { needs: ['barbell'], pattern: 'hinge', syn: ['روماني', 'رجل ميت', 'rdl', 'رفعة رومانية', 'رومانية'] },
    'lying-leg-curl': { needs: ['machine'], pattern: 'hinge', syn: ['ليج كيرل', 'leg curl'] },
    'seated-leg-curl': { needs: ['machine'], pattern: 'hinge', syn: ['ليج كيرل جالس', 'leg curl'] },
    'good-morning': { needs: ['barbell'], pattern: 'hinge', syn: ['جود مورنينج', 'good morning'] },
    'deadlift': { needs: ['barbell'], pattern: 'hinge', syn: ['ديدليفت', 'رف ميت', 'deadlift', 'رفعة ميتة', 'رفعة', 'ميتة', 'الرفعة الميتة'] },
    'glute-bridge': { needs: [], pattern: 'hinge', syn: ['جسر', 'مؤخرة أرضي', 'bridge'] },
    'cable-kickback': { needs: ['cable'], pattern: 'hinge', syn: ['رف المؤخرة', 'kickback'] },
    'standing-calf-raise': { needs: ['machine'], pattern: 'calves', syn: ['سمانة', 'calf'] },
    'seated-calf-raise': { needs: ['machine'], pattern: 'calves', syn: ['سمانة جالس', 'calf'] },
    'calf-press': { needs: ['machine'], pattern: 'calves', syn: ['سمانة ليج برس', 'calf press'] },
    'donkey-calf-raise': { needs: ['surface'], pattern: 'calves', syn: ['سمانة دونكي', 'donkey calf'] },
    'reverse-curl': { needs: ['dumbbell'], pattern: 'arms', syn: ['ريفييرس', 'ساعد', 'reverse curl'] },
    'zottman-curl': { needs: ['dumbbell'], pattern: 'arms', syn: ['زوت مان', 'zottman'] },
    'reverse-plate-curl': { needs: [], pattern: 'arms', syn: ['قرص', 'plate curl'] },
    'crunch': { needs: [], pattern: 'core', syn: ['كرنش', 'بطن', 'crunch'] },
    'side-plank': { needs: [], pattern: 'core', syn: ['بلانك جانبي', 'جانبي', 'side plank'] },
    'forearm-plank': { needs: [], pattern: 'core', syn: ['بلانك', 'بلانك أمامي', 'ثبات', 'plank'] },
    'ab-rollout': { needs: ['barbell'], pattern: 'core', syn: ['رول أوت', 'rollout'] },
    'cable-crunch': { needs: ['cable'], pattern: 'core', syn: ['كرنش كيبل', 'cable crunch'] },
    'air-bike': { needs: [], pattern: 'core', syn: ['دراجة أرضية', 'air bike'] },
    'leg-raise': { needs: ['bench'], pattern: 'core', syn: ['رف أرجل', 'leg raise'] },
    'decline-crunch': { needs: ['bench'], pattern: 'core', syn: ['كرنش مائل', 'decline crunch'] },
};

const DEFAULT_PATTERN: Record<string, Pattern> = {
    chest: 'hpush', back: 'hpull', shoulders: 'shoulders', biceps: 'arms', triceps: 'arms',
    quads: 'squat', hams: 'hinge', glutes: 'hinge', calves: 'calves', forearms: 'arms', core: 'core', cardio: 'other',
};

const EQ_NEEDS: Record<string, NeedId[]> = {
    barbell: ['barbell'], dumbbell: ['dumbbell'], machine: ['machine'], cable: ['cable'],
    bodyweight: [], band: ['band'], kettlebell: ['kettlebell'], other: [],
};

export function metaOf(ex: Exercise): ExMeta {
    const m = M[ex.id] || {};
    return {
        needs: (m.needs ?? EQ_NEEDS[ex.eq] ?? []) as NeedId[],
        pattern: (m.pattern ?? DEFAULT_PATTERN[ex.group] ?? 'other') as Pattern,
        syn: m.syn ?? [],
        perSide: m.perSide,
        artNote: m.artNote,
    };
}

/** Drawings that show the closest available frame rather than the exact movement. */
export const ART_NOTES: Record<string, { en: string; ar: string }> = {
    'lat-pulldown-overhand': { en: 'The drawing shows the pulldown with a V handle; the bar path is the same.', ar: 'الرسم يوضح السحب بمقبض V، ومسار الحركة واحد.' },
    'one-arm-dumbbell-row': { en: 'The drawing shows the bent-over row posture with a barbell.', ar: 'الرسم يوضح وضع التجديف المنحني بالبار.' },
    'pec-deck': { en: 'The drawing shows the fly arc with dumbbells; the machine arc is the same.', ar: 'الرسم يوضح قوس التفتيح بالدمبل، وقوس الجهاز واحد.' },
    'barbell-hip-thrust': { en: 'The drawing shows the floor bridge; the bench-supported thrust is the same hip movement.', ar: 'الرسم يوضح الجسر الأرضي، ودفع الحوض على البنش نفس حركة المفصل.' },
    'bulgarian-split-squat': { en: 'The drawing shows the rear lunge; the Bulgarian squat adds a raised back foot.', ar: 'الرسم يوضح اللانجز الخلفي، والبلغاري يضيف رفع القدم الخلفية.' },
    'bodyweight-squat': { en: 'The drawing shows the squat holding dumbbells; the movement is the same without them.', ar: 'الرسم يوضح السكوات بالدمبل، والحركة واحدة بدونه.' },
    'goblet-squat': { en: 'The drawing shows a dumbbell squat; the goblet hold keeps the weight at the chest.', ar: 'الرسم يوضح السكوات بالدمبل، ومسكة الجوبلت تحفظ الوزن عند الصدر.' },
    'forearm-plank': { en: 'The drawing shows the push-up position; the plank holds the same line on the forearms.', ar: 'الرسم يوضح وضع الضغط، والبلانك يحفظ نفس الخط على الساعدين.' },
    'incline-push-up': { en: 'The drawing shows the floor push-up; the incline version raises the hands.', ar: 'الرسم يوضح الضغط على الأرض، والنسخة المائلة ترفع اليدين.' },
};

export function needsMet(needs: NeedId[], owned: EquipId[]): boolean {
    const has = new Set<EquipId>(owned);
    if (has.has('bodyweight') === false && needs.length === 0) return true;
    return needs.every((n) => {
        if (n === 'incline-bench') return has.has('bench');
        if (n === 'surface') return has.has('bench') || has.has('machine');
        if (n === 'bench') return has.has('bench');
        return has.has(n as EquipId);
    });
}

/** Equipment the trainee is missing for this exercise, for the swap suggestion. */
export function missingNeeds(needs: NeedId[], owned: EquipId[]): NeedId[] {
    const has = new Set<EquipId>(owned);
    return needs.filter((n) => {
        if (n === 'incline-bench') return !has.has('bench');
        if (n === 'surface') return !(has.has('bench') || has.has('machine'));
        if (n === 'bench') return !has.has('bench');
        return !has.has(n as EquipId);
    });
}
