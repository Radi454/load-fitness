import type { Exercise } from '../lib/types';

// Library structure, muscle tagging, cues and Arabic text are editorial work for this app.
// Illustrations: Everkinetic (everkinetic.com), CC BY-SA 4.0, adapted as described in Settings > Media and sources.

export const EXERCISES: Exercise[] = [
    {
        id: 'bench-press', ek: '0042', group: 'chest', eq: 'barbell', level: 'beginner',
        primary: ['pecs'], secondary: ['triceps', 'frontdelts'], tier: 1,
        why: { en: 'Stable press you can load heavily for years', ar: 'دفع ثابت يتحمل أوزاناً كبيرة لسنوات' },
        reps: [5, 10], unit: 'reps', rest: 180,
        name: { en: 'Barbell bench press', ar: 'بنش برس بالبار' },
        steps: {
            en: ['Lie flat with feet planted, shoulder blades pulled back and down, bar over mid-chest.', 'Lower the bar under control until it touches the lower chest, elbows about 45-70 degrees from the torso.', 'Press back up over the shoulder joint and stop just short of locking out hard.'],
            ar: ['استلقِ على البنش والقدمان ثابتتان، اضمم لوحي الكتف للخلف والأسفل والبار فوق منتصف الصدر.', 'أنزل البار بتحكم حتى يلامس أسفل الصدر، والكوع بزاوية 45-70 درجة عن الجذع.', 'ادفع البار لأعلى فوق مفصل الكتف دون قفل الكوع بقوة.'],
        },
        mistakes: {
            en: ['Bouncing the bar off the chest to move more weight.', 'Letting the elbows flare straight out to the sides, which shifts load to the shoulder joint.'],
            ar: ['ارتداد البار من الصدر لتحميل وزن أكبر.', 'فتح الكوع للخارج تماماً فينتقل الحمل إلى مفصل الكتف.'],
        },
    },
    {
        id: 'dumbbell-bench', ek: '0055', group: 'chest', eq: 'dumbbell', level: 'beginner',
        primary: ['pecs'], secondary: ['triceps', 'frontdelts'], tier: 1,
        why: { en: 'Longer range and independent arms, easier on the shoulders', ar: 'مدى حركة أطول وذراعان مستقلتان، ألطف على الكتف' },
        reps: [6, 12], unit: 'reps', rest: 150,
        name: { en: 'Dumbbell bench press', ar: 'بنش برس بالدمبل' },
        steps: {
            en: ['Start with the dumbbells at chest level, palms facing forward or slightly turned in.', 'Press up and slightly together until the arms are straight over the chest.', 'Lower until you feel a stretch across the chest, keeping the elbows under the wrists.'],
            ar: ['ابدأ والدمبل عند مستوى الصدر والكفان للأمام أو مائلان قليلاً للداخل.', 'ادفع لأعلى مع تقريب بسيط حتى تستقيم الذراعان فوق الصدر.', 'أنزل حتى تشعر بشد في الصدر مع بقاء الكوع تحت الرسغ.'],
        },
        mistakes: {
            en: ['Clanging the dumbbells together at the top and losing tension.', 'Dropping too deep with heavy weight and stressing the shoulder capsule.'],
            ar: ['ضرب الدمبل ببعضه أعلى الحركة وفقد الشد.', 'النزول أعمق من قدرتك بوزن ثقيل والضغط على محفظة الكتف.'],
        },
    },
    {
        id: 'incline-barbell-press', ek: '0043', group: 'chest', eq: 'barbell', level: 'beginner',
        primary: ['pecs'], secondary: ['frontdelts', 'triceps'], tier: 1,
        why: { en: 'Loads the upper chest with a bench angle of 15-30 degrees', ar: 'يحمّل أعلى الصدر بزاوية 15-30 درجة' },
        reps: [6, 10], unit: 'reps', rest: 150,
        name: { en: 'Incline barbell press', ar: 'بنش مايل بالبار' },
        steps: {
            en: ['Set the bench to 15-30 degrees; steeper turns it into a shoulder press.', 'Lower the bar to the upper chest with the elbows slightly tucked.', 'Press up and back over the collarbone line.'],
            ar: ['اضبط البنش على 15-30 درجة؛ الزيادة تحوله إلى تمرين كتف.', 'أنزل البار إلى أعلى الصدر والكوع مضموم قليلاً.', 'ادفع لأعلى وللخلف فوق خط عظمة الترقوة.'],
        },
        mistakes: {
            en: ['Setting the incline too high and turning it into a press for the front delts.', 'Letting the bar drift toward the neck.'],
            ar: ['رفع زاوية البنش كثيراً فيصبح تمرين كتف أمامي.', 'انحراف البار ناحية الرقبة.'],
        },
    },
    {
        id: 'dumbbell-fly', ek: '0056', group: 'chest', eq: 'dumbbell', level: 'beginner',
        primary: ['pecs'], secondary: ['frontdelts'], tier: 2,
        why: { en: 'Isolates the chest at a long muscle length', ar: 'يعزل الصدر عند طول عضلي أكبر' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Dumbbell fly', ar: 'دمبل فلاي' },
        steps: {
            en: ['Start with the arms above the chest, elbows softly bent and fixed at that angle.', 'Open the arms in a wide arc until the chest stretches, keeping the elbow angle constant.', 'Bring the arms back together over the chest by squeezing, not by pressing.'],
            ar: ['ابدأ والذراعان فوق الصدر والكوع مثني قليلاً وثابتاً على هذه الزاوية.', 'افتح الذراعين في قوس واسع حتى يتمدد الصدر مع ثبات زاوية الكوع.', 'أعد الذراعين فوق الصدر بالضم لا بالدفع.'],
        },
        mistakes: {
            en: ['Turning the fly into a press by bending and straightening the elbows.', 'Going too deep with heavy dumbbells and straining the front of the shoulder.'],
            ar: ['تحويل الفلاي إلى دفع بثني الكوع وفرده.', 'النزول بعمق كبير بدمبل ثقيل وإجهاد مقدمة الكتف.'],
        },
    },
    {
        id: 'cable-crossover', ek: '0048', group: 'chest', eq: 'cable', level: 'beginner',
        primary: ['pecs'], secondary: ['frontdelts'], tier: 2,
        why: { en: 'Constant tension through the whole arc', ar: 'شد ثابت خلال القوس كله' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Cable crossover', ar: 'كيبل كروس أوفر' },
        steps: {
            en: ['Set the pulleys above shoulder height and take a short step forward with one foot.', 'Bring both handles down and across in front of the hips with a soft elbow bend.', 'Return slowly until you feel the chest stretch, without letting the shoulders roll forward.'],
            ar: ['اضبط البكرتين أعلى من الكتف وخطِ خطوة قصيرة للأمام.', 'اسحب المقبضين لأسفل وأمام الحوض مع ثني بسيط للكوع.', 'ارجع ببطء حتى تشعر بتمدد الصدر دون تدوير الكتف للأمام.'],
        },
        mistakes: {
            en: ['Using body weight to swing the handles down.', 'Standing too upright so the movement becomes a press.'],
            ar: ['استخدام وزن الجسم لدفع المقبضين.', 'الوقوف مستقيماً تماماً فيصبح التمرين دفعاً.'],
        },
    },
    {
        id: 'chest-dip', ek: '0054', group: 'chest', eq: 'bodyweight', level: 'intermediate',
        primary: ['pecs'], secondary: ['triceps', 'frontdelts'], tier: 2,
        why: { en: 'Heavy chest stimulus with no equipment beyond parallel bars', ar: 'تحفيز قوي للصدر بدون أدوات سوى المتوازي' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Chest dip', ar: 'متوازي للصدر' },
        steps: {
            en: ['Support yourself on parallel bars with the arms straight and the chest slightly forward.', 'Lower until the upper arms are about parallel to the floor, leaning the torso forward.', 'Press back up without shrugging or bouncing at the bottom.'],
            ar: ['ارتكز على المتوازي والذراعان مستقيمتان والصدر مائل للأمام قليلاً.', 'أنزل حتى يصبح العضد موازياً للأرض مع ميل الجذع للأمام.', 'ادفع لأعلى دون رفع الكتفين أو ارتداد في الأسفل.'],
        },
        mistakes: {
            en: ['Dropping far below parallel before the shoulders are ready for it.', 'Staying too upright, which shifts the work to the triceps.'],
            ar: ['النزول أعمق من التوازي قبل جاهزية الكتف.', 'البقاء مستقيماً جداً فينتقل الحمل إلى الترايسبس.'],
        },
    },
    {
        id: 'push-up', ek: '0077', group: 'chest', eq: 'bodyweight', level: 'beginner',
        primary: ['pecs'], secondary: ['triceps', 'frontdelts', 'abs'], tier: 3,
        why: { en: 'Scalable anywhere, limited by body weight for progression', ar: 'قابل للتدرج في أي مكان، لكن التحميل محدود بوزن الجسم' },
        reps: [10, 20], unit: 'reps', rest: 90,
        name: { en: 'Push-up', ar: 'بوش أب' },
        steps: {
            en: ['Hands slightly wider than the shoulders, body in one line from head to heels.', 'Lower until the chest is a fist from the floor, elbows about 45 degrees from the torso.', 'Push the floor away and keep the hips from sagging.'],
            ar: ['اليدان أعرض قليلاً من الكتف والجسم في خط واحد من الرأس للكعب.', 'أنزل حتى يقترب الصدر من الأرض بقبضة والكوع بزاوية 45 درجة.', 'ادفع الأرض بعيداً وحافظ على الحوض دون هبوط.'],
        },
        mistakes: {
            en: ['Hips sagging or rising so the movement becomes a spine exercise.', 'Hands too far forward, which overloads the shoulder.'],
            ar: ['هبوط الحوض أو ارتفاعه فيصبح التمرين للعمود الفقري.', 'وضع اليدين بعيداً جداً للأمام مما يزيد الحمل على الكتف.'],
        },
    },
    {
        id: 'pull-up', ek: '0087', group: 'back', eq: 'bodyweight', level: 'intermediate',
        primary: ['lats'], secondary: ['biceps', 'midback'], tier: 1,
        why: { en: 'Highest lat tension per set when you can do 5 or more', ar: 'أعلى شد على اللاتس لكل مجموعة إذا قدرت على 5 تكرارات أو أكثر' },
        reps: [5, 12], unit: 'reps', rest: 150,
        name: { en: 'Pull-up', ar: 'عقلة قبضة أمامية' },
        steps: {
            en: ['Hang from the bar with an overhand grip a little wider than the shoulders.', 'Pull the elbows down toward the ribs and bring the chest toward the bar.', 'Lower under control to a full hang without losing shoulder position.'],
            ar: ['تعلق بالبار بقبضة أمامية أعرض قليلاً من الكتف.', 'اسحب الكوع لأسفل ناحية الأضلاع وقرّب الصدر من البار.', 'أنزل بتحكم حتى التعليق الكامل دون فقد وضع الكتف.'],
        },
        mistakes: {
            en: ['Kipping or swinging the legs to get up.', 'Stopping halfway down, which cuts the range the lats work through.'],
            ar: ['التأرجح بالأرجل للصعود.', 'التوقف في منتصف النزول مما يقلل مدى عمل اللاتس.'],
        },
    },
    {
        id: 'chin-up', ek: '0089', group: 'back', eq: 'bodyweight', level: 'intermediate',
        primary: ['lats'], secondary: ['biceps', 'midback'], tier: 1,
        why: { en: 'Same pattern as the pull-up with more biceps involvement', ar: 'نفس نمط العقلة مع مشاركة أكبر للبايسبس' },
        reps: [5, 12], unit: 'reps', rest: 150,
        name: { en: 'Chin-up', ar: 'عقلة قبضة سفلية' },
        steps: {
            en: ['Hang with the palms facing you at about shoulder width.', 'Pull until the chin passes the bar, driving the elbows toward the floor.', 'Lower slowly to straight arms.'],
            ar: ['تعلق والكفان في اتجاهك بعرض الكتف تقريباً.', 'اسحب حتى تتجاوز الذقن البار مع دفع الكوع نحو الأرض.', 'أنزل ببطء حتى استقامة الذراعين.'],
        },
        mistakes: {
            en: ['Craning the neck to get the chin over the bar.', 'Letting the shoulders shrug up at the bottom of the hang.'],
            ar: ['مد الرقبة لعبور الذقن.', 'ترك الكتفين يرتفعان في أسفل التعليق.'],
        },
    },
    {
        id: 'v-bar-pulldown', ek: '0096', group: 'back', eq: 'cable', level: 'beginner',
        primary: ['lats'], secondary: ['biceps', 'midback'], tier: 1,
        why: { en: 'Pull-up pattern you can load precisely', ar: 'نمط العقلة مع إمكانية تحميل دقيق' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'V-bar lat pulldown', ar: 'سحب أمامي بقبضة V' },
        steps: {
            en: ['Sit tall, thighs under the pad, and take the V handle with straight arms.', 'Pull the handle to the upper chest by driving the elbows down and back.', 'Let the arms rise slowly until the lats are fully stretched.'],
            ar: ['اجلس مستقيماً والفخذان تحت الوسادة وأمسك المقبض V والذراعان مستقيمتان.', 'اسحب المقبض إلى أعلى الصدر بدفع الكوع لأسفل وللخلف.', 'دع الذراعين ترتفعان ببطء حتى تمدد اللاتس.'],
        },
        mistakes: {
            en: ['Leaning back far and turning it into a row.', 'Pulling the handle behind the neck.'],
            ar: ['الميل للخلف كثيراً فيتحول إلى سحب أرضي.', 'سحب المقبض خلف الرقبة.'],
        },
    },
    {
        id: 'seated-cable-row', ek: '0025', group: 'back', eq: 'cable', level: 'beginner',
        primary: ['midback'], secondary: ['lats', 'biceps', 'reardelts'], tier: 1,
        why: { en: 'Stable horizontal pull that is easy to progress', ar: 'سحب أفقي ثابت وسهل التحميل التدريجي' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Seated cable row', ar: 'سحب أرضي جالس' },
        steps: {
            en: ['Sit with a slight forward lean at the hips and the chest up, knees softly bent.', 'Pull the handle to the lower ribs, squeezing the shoulder blades together.', 'Extend the arms fully and let the shoulder blades travel forward before the next rep.'],
            ar: ['اجلس بميل بسيط من الحوض والصدر مرفوع والركبتان مثنيتان قليلاً.', 'اسحب المقبض إلى أسفل الأضلاع مع ضم لوحي الكتف.', 'امدد الذراعين تماماً ودع لوحي الكتف يتقدمان قبل التكرار التالي.'],
        },
        mistakes: {
            en: ['Rocking the torso back and forth to move the stack.', 'Shrugging the shoulders toward the ears during the pull.'],
            ar: ['تأرجح الجذع للأمام والخلف لتحريك الأثقال.', 'رفع الكتفين ناحية الأذنين أثناء السحب.'],
        },
    },
    {
        id: 't-bar-row', ek: '0029', group: 'back', eq: 'barbell', level: 'intermediate',
        primary: ['midback'], secondary: ['lats', 'biceps', 'traps'], tier: 1,
        why: { en: 'Heavy row with a braced torso', ar: 'سحب ثقيل بجذع مسنود' },
        reps: [6, 10], unit: 'reps', rest: 150,
        name: { en: 'T-bar row', ar: 'تي بار رو' },
        steps: {
            en: ['Set the chest pad or hinge over the bar with a flat back and braced core.', 'Row the handle to the lower chest, elbows close to the body.', 'Lower until the arms are straight and the shoulder blades open.'],
            ar: ['اضبط مسند الصدر أو انحنِ فوق البار بظهر مستقيم وبطن مشدود.', 'اسحب المقبض إلى أسفل الصدر والكوع قريب من الجسم.', 'أنزل حتى استقامة الذراعين وانفتاح لوحي الكتف.'],
        },
        mistakes: {
            en: ['Jerking with the lower back instead of pulling with the arms.', 'Cutting the range short at the top.'],
            ar: ['السحب بأسفل الظهر بدلاً من الذراعين.', 'تقصير المدى في أعلى الحركة.'],
        },
    },
    {
        id: 'straight-arm-pulldown', ek: '0092', group: 'back', eq: 'cable', level: 'intermediate',
        primary: ['lats'], secondary: ['midback'], tier: 2,
        why: { en: 'Trains the lats with the biceps taken out', ar: 'يدرب اللاتس مع استبعاد البايسبس' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Straight-arm pulldown', ar: 'سحب بذراع مستقيمة' },
        steps: {
            en: ['Stand a step back from a high pulley with a slight forward hinge at the hips.', 'Keep the elbows almost straight and sweep the handle down to the thighs.', 'Let the arms rise back to shoulder height without arching the lower back.'],
            ar: ['قف خطوة بعيداً عن البكرة العالية مع ميل بسيط من الحوض.', 'أبقِ الكوع شبه مستقيم واسحب المقبض لأسفل إلى الفخذ.', 'دع الذراعين ترتفعان إلى مستوى الكتف دون تقويس أسفل الظهر.'],
        },
        mistakes: {
            en: ['Bending the elbows so it becomes a pushdown.', 'Using a heavy weight that forces the torso to swing.'],
            ar: ['ثني الكوع فيتحول إلى دفع.', 'استخدام وزن ثقيل يجبر الجذع على التأرجح.'],
        },
    },
    {
        id: 'underhand-pulldown', ek: '0095', group: 'back', eq: 'cable', level: 'beginner',
        primary: ['lats'], secondary: ['biceps', 'midback'], tier: 2,
        why: { en: 'Comfortable lat work for shoulders that dislike wide grips', ar: 'عمل مريح للاتس لمن لا يناسبه القبض العريض' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Underhand lat pulldown', ar: 'سحب أمامي بقبضة سفلية' },
        steps: {
            en: ['Take the bar underhand at shoulder width and sit tall.', 'Pull the bar to the collarbone while keeping the chest lifted.', 'Return until the arms are straight and the lats stretch.'],
            ar: ['أمسك البار بقبضة سفلية بعرض الكتف واجلس مستقيماً.', 'اسحب البار إلى الترقوة مع الحفاظ على الصدر مرفوعاً.', 'ارجع حتى استقامة الذراعين وتمدد اللاتس.'],
        },
        mistakes: {
            en: ['Pulling with the arms only and never moving the shoulder blades.', 'Leaning back to cheat the last reps.'],
            ar: ['السحب بالذراعين فقط دون تحريك لوحي الكتف.', 'الميل للخلف لتمرير آخر التكرارات.'],
        },
    },
    {
        id: 'back-extension', ek: '0103', group: 'back', eq: 'machine', level: 'beginner',
        primary: ['erectors'], secondary: ['glutes', 'hams'], tier: 3,
        why: { en: 'Direct work for the lower back, easy to overdo', ar: 'عمل مباشر لأسفل الظهر، وسهل المبالغة فيه' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Back extension', ar: 'تمرين أسفل الظهر' },
        steps: {
            en: ['Set the pad just below the hip crease and cross the arms over the chest.', 'Lower the torso until you feel the hamstrings and lower back stretch.', 'Rise until the body is in one straight line, not beyond.'],
            ar: ['اضبط الوسادة أسفل ثنية الحوض وضع الذراعين على الصدر.', 'أنزل الجذع حتى تشعر بتمدد الفخذ الخلفي وأسفل الظهر.', 'ارتفع حتى يصبح الجسم في خط مستقيم دون زيادة.'],
        },
        mistakes: {
            en: ['Hyperextending past a straight line at the top.', 'Using a fast, bouncing tempo.'],
            ar: ['تجاوز الخط المستقيم في الأعلى.', 'استخدام إيقاع سريع ومرتدد.'],
        },
    },
    {
        id: 'barbell-shoulder-press', ek: '0011', group: 'shoulders', eq: 'barbell', level: 'intermediate',
        primary: ['frontdelts'], secondary: ['triceps', 'sidedelts'], tier: 1,
        why: { en: 'Heaviest overhead loading for the delts', ar: 'أثقل تحميل للكتف فوق الرأس' },
        reps: [5, 10], unit: 'reps', rest: 150,
        name: { en: 'Barbell shoulder press', ar: 'كتف أمامي بالبار' },
        steps: {
            en: ['Stand or sit with the bar at collarbone height, grip just outside the shoulders.', 'Brace the core and press the bar overhead, moving the head slightly back and then through.', 'Lower to the collarbone under control.'],
            ar: ['قف أو اجلس والبار عند الترقوة والقبضة أعرض قليلاً من الكتف.', 'شد البطن وادفع البار لأعلى مع إرجاع الرأس قليلاً ثم تمريره للأمام.', 'أنزل إلى الترقوة بتحكم.'],
        },
        mistakes: {
            en: ['Leaning back so far that it becomes an incline press.', 'Pressing around the head instead of moving it out of the way.'],
            ar: ['الميل للخلف كثيراً فيصبح بنش مايل.', 'الدفع حول الرأس بدلاً من إبعاده عن المسار.'],
        },
    },
    {
        id: 'dumbbell-shoulder-press', ek: '0012', group: 'shoulders', eq: 'dumbbell', level: 'beginner',
        primary: ['frontdelts'], secondary: ['triceps', 'sidedelts'], tier: 1,
        why: { en: 'Friendly pressing path with independent arms', ar: 'مسار دفع مريح وذراعان مستقلتان' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Dumbbell shoulder press', ar: 'كتف بالدمبل' },
        steps: {
            en: ['Sit with back support and hold the dumbbells at ear height, palms forward.', 'Press up until the arms are straight, keeping the ribs down.', 'Lower until the elbows are just below shoulder height.'],
            ar: ['اجلس بمسند للظهر والدمبل عند مستوى الأذن والكفان للأمام.', 'ادفع لأعلى حتى استقامة الذراعين مع الحفاظ على الأضلاع للأسفل.', 'أنزل حتى يصبح الكوع أسفل مستوى الكتف قليلاً.'],
        },
        mistakes: {
            en: ['Arching the lower back to press heavier.', 'Letting the dumbbells drift forward of the shoulders.'],
            ar: ['تقويس أسفل الظهر لدفع وزن أكبر.', 'انحراف الدمبل للأمام عن خط الكتف.'],
        },
    },
    {
        id: 'arnold-press', ek: '0006', group: 'shoulders', eq: 'dumbbell', level: 'intermediate',
        primary: ['frontdelts'], secondary: ['sidedelts', 'triceps'], tier: 2,
        why: { en: 'Rotation adds front and side delt range, not more load', ar: 'الدوران يزيد المدى للأمام والجانب لا الوزن' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Arnold press', ar: 'أرنولد برس' },
        steps: {
            en: ['Start with the dumbbells in front of the shoulders, palms facing you.', 'Rotate the palms outward as you press overhead in one smooth turn.', 'Reverse the rotation on the way down.'],
            ar: ['ابدأ والدمبل أمام الكتف والكفان في اتجاهك.', 'دوّر الكفين للخارج أثناء الدفع لأعلى في حركة واحدة.', 'اعكس الدوران في النزول.'],
        },
        mistakes: {
            en: ['Rushing the rotation and losing control of the dumbbells.', 'Using a weight too heavy to rotate through the full range.'],
            ar: ['التعجل في الدوران وفقد السيطرة على الدمبل.', 'استخدام وزن ثقيل يمنع الدوران بمدى كامل.'],
        },
    },
    {
        id: 'lateral-raise', ek: '0018', group: 'shoulders', eq: 'dumbbell', level: 'beginner',
        primary: ['sidedelts'], secondary: ['frontdelts'], tier: 1,
        why: { en: 'Direct side delt work with high reps and low fatigue', ar: 'عمل مباشر للكتف الجانبي بتكرارات عالية وإجهاد منخفض' },
        reps: [10, 20], unit: 'reps', rest: 60,
        name: { en: 'Lateral raise', ar: 'رف جانبي' },
        steps: {
            en: ['Stand with a slight forward lean, dumbbells at the sides and elbows softly bent.', 'Raise the arms out to the sides to about shoulder height, leading with the elbows.', 'Lower slowly, resisting the whole way down.'],
            ar: ['قف بميل بسيط للأمام والدمبل بجانب الجسم والكوع مثني قليلاً.', 'ارفع الذراعين للجانب حتى مستوى الكتف مع قيادة الحركة بالكوع.', 'أنزل ببطء مع مقاومة الحركة طول الطريق.'],
        },
        mistakes: {
            en: ['Swinging the weight up with the hips.', 'Shrugging the traps to lift the arms higher than shoulder height.'],
            ar: ['تأرجح الوزن بالحوض.', 'رفع الترابيس للوصول لأعلى من مستوى الكتف.'],
        },
    },
    {
        id: 'front-raise', ek: '0033', group: 'shoulders', eq: 'dumbbell', level: 'beginner',
        primary: ['frontdelts'], secondary: ['sidedelts'], tier: 3,
        why: { en: 'Often redundant with pressing volume', ar: 'غالباً زائد عن حاجة الدفع' },
        reps: [10, 15], unit: 'reps', rest: 60,
        name: { en: 'Front raise', ar: 'رف أمامي' },
        steps: {
            en: ['Stand tall with the dumbbells in front of the thighs, palms down.', 'Raise one or both arms to shoulder height with a soft elbow.', 'Lower slowly without swinging.'],
            ar: ['قف مستقيماً والدمبل أمام الفخذ والكفان للأسفل.', 'ارفع ذراعاً أو الاثنين إلى مستوى الكتف مع ثني بسيط للكوع.', 'أنزل ببطء دون تأرجح.'],
        },
        mistakes: {
            en: ['Leaning back and using momentum.', 'Raising above shoulder height and shifting to the traps.'],
            ar: ['الميل للخلف واستخدام الزخم.', 'الرفع أعلى من الكتف فينتقل الحمل للترابيس.'],
        },
    },
    {
        id: 'rear-delt-raise', ek: '0017', group: 'shoulders', eq: 'cable', level: 'intermediate',
        primary: ['reardelts'], secondary: ['midback', 'traps'], tier: 2,
        why: { en: 'Balances pressing volume and supports shoulder health', ar: 'يوازن حجم الدفع ويدعم صحة الكتف' },
        reps: [12, 20], unit: 'reps', rest: 60,
        name: { en: 'Bent-over cable rear delt raise', ar: 'رف خلفي بالكيبل' },
        steps: {
            en: ['Set both pulleys at chest height and cross the handles in front of you.', 'Hinge slightly forward and pull the arms out and back, leading with the elbows.', 'Return slowly until the arms are in front of the chest again.'],
            ar: ['اضبط البكرتين على مستوى الصدر وأمسك المقبضين متقاطعين أمامك.', 'انحنِ قليلاً للأمام واسحب الذراعين للخارج والخلف بقيادة الكوع.', 'ارجع ببطء حتى تعود الذراعان أمام الصدر.'],
        },
        mistakes: {
            en: ['Using the mid-back to row instead of the rear delts to raise.', 'Shrugging the neck during the pull.'],
            ar: ['استخدام وسط الظهر للسحب بدلاً من الكتف الخلفي للرفع.', 'شد الرقبة أثناء السحب.'],
        },
    },
    {
        id: 'upright-row', ek: '0014', group: 'shoulders', eq: 'barbell', level: 'beginner',
        primary: ['sidedelts'], secondary: ['traps', 'frontdelts'], tier: 3,
        why: { en: 'Useful but can pinch the shoulder above chest height', ar: 'مفيد لكنه قد يضغط الكتف إذا تجاوز الصدر' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Upright row', ar: 'سحب عمودي' },
        steps: {
            en: ['Hold the bar at thigh level with a grip about shoulder width.', 'Pull the bar up along the body, stopping at lower-chest height.', 'Lower under control and keep the elbows below the wrists.'],
            ar: ['أمسك البار عند الفخذ بقبضة بعرض الكتف تقريباً.', 'اسحب البار لأعلى بمحاذاة الجسم وتوقف عند أسفل الصدر.', 'أنزل بتحكم وأبقِ الكوع أسفل الرسغ.'],
        },
        mistakes: {
            en: ['Pulling to the chin, which narrows the space under the shoulder.', 'Using a very narrow grip with a heavy load.'],
            ar: ['السحب إلى الذقن مما يضيق المساحة تحت الكتف.', 'استخدام قبضة ضيقة جداً بوزن ثقيل.'],
        },
    },
    {
        id: 'barbell-curl', ek: '0211', group: 'biceps', eq: 'barbell', level: 'beginner',
        primary: ['biceps'], secondary: ['forearms'], tier: 1,
        why: { en: 'Simple to load and easy to measure progress', ar: 'سهل التحميل وقابل لقياس التقدم' },
        reps: [8, 12], unit: 'reps', rest: 90,
        name: { en: 'Barbell curl', ar: 'بايسبس بالبار' },
        steps: {
            en: ['Stand with the bar at thigh level, elbows close to the ribs.', 'Curl the bar up without letting the elbows travel forward.', 'Lower until the arms are almost straight, keeping tension.'],
            ar: ['قف والبار عند الفخذ والكوع قريب من الأضلاع.', 'ارفع البار دون تحريك الكوع للأمام.', 'أنزل حتى تقترب الذراعان من الاستقامة مع بقاء الشد.'],
        },
        mistakes: {
            en: ['Swinging the hips to start the rep.', 'Letting the elbows drift forward and turning it into a front raise.'],
            ar: ['تأرجح الحوض لبدء التكرار.', 'انزلاق الكوع للأمام فيتحول إلى رف أمامي.'],
        },
    },
    {
        id: 'dumbbell-curl', ek: '0224', group: 'biceps', eq: 'dumbbell', level: 'beginner',
        primary: ['biceps'], secondary: ['forearms'], tier: 1,
        why: { en: 'Supination and independent arms, gentle on the wrists', ar: 'لف الكف واستقلال الذراعين، ألطف على الرسغ' },
        reps: [8, 12], unit: 'reps', rest: 90,
        name: { en: 'Dumbbell curl', ar: 'بايسبس بالدمبل' },
        steps: {
            en: ['Start with the palms facing in and the elbows at the sides.', 'Curl up and turn the palm toward the ceiling as you go.', 'Lower slowly and rotate back to neutral at the bottom.'],
            ar: ['ابدأ والكفان للداخل والكوع بجانب الجسم.', 'ارفع مع تدوير الكف ناحية السقف.', 'أنزل ببطء وأعد الدوران للوضع المحايد في الأسفل.'],
        },
        mistakes: {
            en: ['Curling both arms with a big body swing.', 'Stopping short of the bottom and losing the stretch.'],
            ar: ['الرفع بحركة كبيرة من الجسم.', 'التوقف قبل أسفل الحركة وفقد التمدد.'],
        },
    },
    {
        id: 'incline-curl', ek: '0214', group: 'biceps', eq: 'dumbbell', level: 'beginner',
        primary: ['biceps'], secondary: ['forearms'], tier: 1,
        why: { en: 'Stretches the long head more than a standing curl', ar: 'يمدد الرأس الطويل أكثر من الرف واقفاً' },
        reps: [8, 12], unit: 'reps', rest: 90,
        name: { en: 'Incline dumbbell curl', ar: 'بايسبس على بنش مايل' },
        steps: {
            en: ['Sit back on a bench set to 45-60 degrees with the arms hanging behind the torso.', 'Curl the dumbbells up without lifting the elbows from the sides.', 'Lower all the way to a full stretch.'],
            ar: ['اجلس على بنش بزاوية 45-60 درجة والذراعان متدليتان خلف الجذع.', 'ارفع الدمبل دون رفع الكوع عن الجانب.', 'أنزل حتى التمدد الكامل.'],
        },
        mistakes: {
            en: ['Lifting the shoulders off the bench to help the curl.', 'Using a weight that makes the bottom position painful rather than stretched.'],
            ar: ['رفع الكتفين عن البنش للمساعدة.', 'استخدام وزن يجعل الوضع السفلي مؤلماً بدل أن يكون ممتداً.'],
        },
    },
    {
        id: 'hammer-curl', ek: '0213', group: 'biceps', eq: 'dumbbell', level: 'beginner',
        primary: ['brachialis'], secondary: ['biceps', 'forearms'], tier: 2,
        why: { en: 'Adds thickness through the brachialis and grip', ar: 'يزيد سماكة العضدية وقوة القبضة' },
        reps: [10, 15], unit: 'reps', rest: 75,
        name: { en: 'Hammer curl', ar: 'هامر كيرل' },
        steps: {
            en: ['Hold the dumbbells with the palms facing each other.', 'Curl up keeping the palms neutral the whole way.', 'Lower under control without swinging.'],
            ar: ['أمسك الدمبل والكفان متقابلان.', 'ارفع مع الحفاظ على الكفين في الوضع المحايد.', 'أنزل بتحكم دون تأرجح.'],
        },
        mistakes: {
            en: ['Turning it into a regular curl halfway up.', 'Using momentum from the lower back.'],
            ar: ['تحويله إلى بايسبس عادي في منتصف الحركة.', 'استخدام زخم من أسفل الظهر.'],
        },
    },
    {
        id: 'preacher-curl', ek: '0239', group: 'biceps', eq: 'barbell', level: 'beginner',
        primary: ['biceps'], secondary: ['forearms'], tier: 2,
        why: { en: 'Removes body English, strong stretch at the bottom', ar: 'يمنع مساعدة الجسم وتمدد قوي في الأسفل' },
        reps: [8, 12], unit: 'reps', rest: 90,
        name: { en: 'Preacher curl', ar: 'بريتشر كيرل' },
        steps: {
            en: ['Set the upper arms flat on the preacher pad with the armpits at the top edge.', 'Curl up to just short of vertical.', 'Lower slowly until the arms are almost straight.'],
            ar: ['ضع العضد مستوياً على مسند البريتشر والإبط عند الحافة العلوية.', 'ارفع حتى قبل الوضع الرأسي بقليل.', 'أنزل ببطء حتى تقترب الذراعان من الاستقامة.'],
        },
        mistakes: {
            en: ['Snapping the elbow straight at the bottom with a heavy bar.', 'Lifting the elbows off the pad.'],
            ar: ['فرد الكوع بقوة في الأسفل بوزن ثقيل.', 'رفع الكوع عن المسند.'],
        },
    },
    {
        id: 'cable-curl', ek: '0212', group: 'biceps', eq: 'cable', level: 'beginner',
        primary: ['biceps'], secondary: ['forearms'], tier: 2,
        why: { en: 'Constant tension with a clean, repeatable path', ar: 'شد ثابت ومسار متكرر بدقة' },
        reps: [10, 15], unit: 'reps', rest: 75,
        name: { en: 'Standing cable curl', ar: 'بايسبس بالكيبل' },
        steps: {
            en: ['Stand a step from a low pulley with the elbows at the sides.', 'Curl the bar up to chest height without leaning back.', 'Return until the arms are straight and the biceps stretch.'],
            ar: ['قف خطوة من البكرة المنخفضة والكوع بجانب الجسم.', 'ارفع البار إلى مستوى الصدر دون ميل للخلف.', 'ارجع حتى استقامة الذراعين وتمدد البايسبس.'],
        },
        mistakes: {
            en: ['Leaning back to move a heavier stack.', 'Letting the shoulders rise during the curl.'],
            ar: ['الميل للخلف لتحريك وزن أكبر.', 'ارتفاع الكتفين أثناء الرفع.'],
        },
    },
    {
        id: 'triceps-pushdown', ek: '0205', group: 'triceps', eq: 'cable', level: 'beginner',
        primary: ['triceps'], secondary: [], tier: 1,
        why: { en: 'Low fatigue, easy to add volume', ar: 'إجهاد منخفض وسهل إضافة حجم' },
        reps: [10, 15], unit: 'reps', rest: 75,
        name: { en: 'Triceps pushdown', ar: 'ترايسبس بالكيبل' },
        steps: {
            en: ['Stand at a high pulley with the elbows pinned to the sides.', 'Push the bar down until the elbows are straight.', 'Let the forearms rise to just above 90 degrees and repeat.'],
            ar: ['قف عند البكرة العالية والكوع ملتصق بالجانب.', 'ادفع البار لأسفل حتى استقامة الكوع.', 'دع الساعد يرتفع إلى ما فوق 90 درجة وأعد التكرار.'],
        },
        mistakes: {
            en: ['Leaning over the bar and using body weight.', 'Letting the elbows flare away from the body.'],
            ar: ['الانحناء على البار واستخدام وزن الجسم.', 'ابتعاد الكوع عن الجسم.'],
        },
    },
    {
        id: 'lying-triceps-press', ek: '0183', group: 'triceps', eq: 'barbell', level: 'intermediate',
        primary: ['triceps'], secondary: [], tier: 1,
        why: { en: 'Long-head stretch with heavy loading', ar: 'تمدد الرأس الطويل مع تحميل ثقيل' },
        reps: [8, 12], unit: 'reps', rest: 90,
        name: { en: 'Lying triceps extension', ar: 'ترايسبس نائم' },
        steps: {
            en: ['Lie on a bench with the bar over the chest and the upper arms angled slightly back.', 'Bend the elbows to lower the bar toward the forehead or behind the head.', 'Extend the elbows without letting the upper arms swing.'],
            ar: ['استلقِ على البنش والبار فوق الصدر والعضد مائل للخلف قليلاً.', 'اثنِ الكوع لتنزل البار ناحية الجبهة أو خلف الرأس.', 'افرد الكوع دون تحريك العضد.'],
        },
        mistakes: {
            en: ['Flaring the elbows wide, which stresses the joint.', 'Turning it into a close-grip press by moving the shoulders.'],
            ar: ['فتح الكوع للخارج مما يجهد المفصل.', 'تحويله إلى بنش قبضة ضيقة بتحريك الكتف.'],
        },
    },
    {
        id: 'overhead-triceps-extension', ek: '0198', group: 'triceps', eq: 'dumbbell', level: 'beginner',
        primary: ['triceps'], secondary: [], tier: 2,
        why: { en: 'Trains the long head at its longest position', ar: 'يدرب الرأس الطويل في أطول وضع' },
        reps: [10, 15], unit: 'reps', rest: 75,
        name: { en: 'Overhead dumbbell triceps extension', ar: 'ترايسبس فوق الرأس بالدمبل' },
        steps: {
            en: ['Hold one dumbbell overhead with both hands, elbows pointing forward.', 'Lower it behind the head by bending the elbows only.', 'Extend back to the top without arching the lower back.'],
            ar: ['أمسك دمبلاً واحداً فوق الرأس بكلتا اليدين والكوع للأمام.', 'أنزله خلف الرأس بثني الكوع فقط.', 'افرد للعودة لأعلى دون تقويس أسفل الظهر.'],
        },
        mistakes: {
            en: ['Letting the elbows flare out to the sides.', 'Arching the back to press the weight up.'],
            ar: ['فتح الكوع للجانبين.', 'تقويس الظهر لدفع الوزن.'],
        },
    },
    {
        id: 'rope-pushdown', ek: '0206', group: 'triceps', eq: 'cable', level: 'beginner',
        primary: ['triceps'], secondary: [], tier: 2,
        why: { en: 'Comfortable grip with a strong lockout squeeze', ar: 'قبضة مريحة وضم قوي في نهاية الحركة' },
        reps: [10, 15], unit: 'reps', rest: 75,
        name: { en: 'Rope pushdown', ar: 'ترايسبس بالحبل' },
        steps: {
            en: ['Take the rope with a neutral grip and the elbows at the sides.', 'Push down and spread the ends apart at the bottom.', 'Return until the forearms pass 90 degrees.'],
            ar: ['أمسك الحبل بقبضة محايدة والكوع بجانب الجسم.', 'ادفع لأسفل وفرّق طرفي الحبل في النهاية.', 'ارجع حتى يتجاوز الساعد 90 درجة.'],
        },
        mistakes: {
            en: ['Shrugging the shoulders forward at the bottom.', 'Using a weight that pulls the elbows away from the body.'],
            ar: ['دفع الكتفين للأمام في الأسفل.', 'استخدام وزن يسحب الكوع بعيداً عن الجسم.'],
        },
    },
    {
        id: 'close-grip-bench', ek: '0049', group: 'triceps', eq: 'barbell', level: 'intermediate',
        primary: ['triceps'], secondary: ['pecs', 'frontdelts'], tier: 2,
        why: { en: 'Heavy triceps loading that also trains the chest', ar: 'تحميل ثقيل للترايسبس مع مشاركة الصدر' },
        reps: [6, 10], unit: 'reps', rest: 150,
        name: { en: 'Close-grip bench press', ar: 'بنش قبضة ضيقة' },
        steps: {
            en: ['Set up as for a bench press with the hands about shoulder width.', 'Lower the bar to the lower chest with the elbows tucked close.', 'Press up, driving the elbows to extend.'],
            ar: ['اضبط الوضع كالبنش برس واليدان بعرض الكتف تقريباً.', 'أنزل البار إلى أسفل الصدر والكوع قريب من الجسم.', 'ادفع لأعلى مع فرد الكوع.'],
        },
        mistakes: {
            en: ['Gripping so narrow that the wrists bend back.', 'Letting the elbows flare and turning it into a chest press.'],
            ar: ['قبضة ضيقة جداً تثني الرسغ للخلف.', 'فتح الكوع فيتحول إلى تمرين صدر.'],
        },
    },
    {
        id: 'bench-dip', ek: '0162', group: 'triceps', eq: 'bodyweight', level: 'beginner',
        primary: ['triceps'], secondary: ['frontdelts'], tier: 3,
        why: { en: 'Convenient but limited by the shoulder position', ar: 'عملي لكنه محدود بوضع الكتف' },
        reps: [10, 15], unit: 'reps', rest: 60,
        name: { en: 'Bench dip', ar: 'ديبس على البنش' },
        steps: {
            en: ['Sit on a bench with the hands beside the hips and slide the hips forward.', 'Lower until the elbows reach about 90 degrees.', 'Press back up without letting the shoulders roll forward.'],
            ar: ['اجلس على البنش واليدان بجانب الحوض ثم قدّم الحوض للأمام.', 'أنزل حتى يصل الكوع إلى 90 درجة تقريباً.', 'ادفع لأعلى دون تدوير الكتف للأمام.'],
        },
        mistakes: {
            en: ['Going very deep with the shoulders internally rotated.', 'Bouncing at the bottom.'],
            ar: ['النزول بعمق كبير مع دوران داخلي للكتف.', 'الارتداد في الأسفل.'],
        },
    },
    {
        id: 'barbell-squat', ek: '0122', group: 'quads', eq: 'barbell', level: 'intermediate',
        primary: ['quads'], secondary: ['glutes', 'hams', 'erectors'], tier: 1,
        why: { en: 'The most loadable quad pattern, trains the whole lower body', ar: 'أكثر نمط تحميلاً للفخذ الأمامي ويدرب الجزء السفلي كله' },
        reps: [5, 10], unit: 'reps', rest: 180,
        name: { en: 'Barbell back squat', ar: 'سكوات خلفي بالبار' },
        steps: {
            en: ['Set the bar on the upper back, feet about shoulder width, toes slightly out.', 'Brace the trunk, sit down between the hips and let the knees travel over the toes.', 'Stand up by driving the floor away, keeping the bar over the mid-foot.'],
            ar: ['ضع البار على أعلى الظهر والقدمان بعرض الكتف وأصابع القدم للخارج قليلاً.', 'شد الجذع وانزل بين الحوضين ودع الركبة تتقدم فوق أصابع القدم.', 'قف بدفع الأرض بعيداً مع بقاء البار فوق منتصف القدم.'],
        },
        mistakes: {
            en: ['Letting the knees collapse inward under load.', 'Losing the brace and rounding the lower back at the bottom.'],
            ar: ['انطباق الركبة للداخل تحت الحمل.', 'فقد شد البطن وتقويس أسفل الظهر في الأسفل.'],
        },
    },
    {
        id: 'front-squat', ek: '0138', group: 'quads', eq: 'barbell', level: 'advanced',
        primary: ['quads'], secondary: ['glutes', 'abs'], tier: 2,
        why: { en: 'More upright torso, more quad demand, harder to hold', ar: 'جذع أكثر استقامة وطلب أعلى على الفخذ، لكنه أصعب في التثبيت' },
        reps: [5, 8], unit: 'reps', rest: 180,
        name: { en: 'Front squat', ar: 'سكوات أمامي' },
        steps: {
            en: ['Rest the bar on the front delts with the elbows high and the fingers under the bar.', 'Squat down keeping the torso as upright as you can.', 'Drive up through the whole foot without dropping the elbows.'],
            ar: ['ضع البار على الكتف الأمامي والكوع مرتفع والأصابع تحت البار.', 'انزل مع الحفاظ على الجذع مستقيماً قدر الإمكان.', 'ادفع لأعلى بالقدم كاملة دون خفض الكوع.'],
        },
        mistakes: {
            en: ['Letting the elbows drop, which tips the bar forward.', 'Cutting depth because the upper back cannot hold the position yet.'],
            ar: ['خفض الكوع مما يميل البار للأمام.', 'تقصير العمق لأن أعلى الظهر لا يثبت الوضع بعد.'],
        },
    },
    {
        id: 'leg-press', ek: '0127', group: 'quads', eq: 'machine', level: 'beginner',
        primary: ['quads'], secondary: ['glutes', 'hams'], tier: 1,
        why: { en: 'Heavy quad work with the spine supported', ar: 'عمل ثقيل للفخذ مع دعم العمود الفقري' },
        reps: [8, 15], unit: 'reps', rest: 150,
        name: { en: 'Leg press', ar: 'ليج برس' },
        steps: {
            en: ['Sit with the lower back against the pad and the feet mid-platform at shoulder width.', 'Lower until the knees reach about 90 degrees or a little more.', 'Press back up without locking the knees hard or lifting the hips.'],
            ar: ['اجلس وأسفل الظهر ملتصق بالمسند والقدمان في منتصف المنصة بعرض الكتف.', 'أنزل حتى تصل الركبة إلى 90 درجة أو أكثر قليلاً.', 'ادفع لأعلى دون قفل الركبة بقوة أو رفع الحوض.'],
        },
        mistakes: {
            en: ['Letting the lower back round off the pad at the bottom.', 'Pressing through the toes so the heels lift.'],
            ar: ['انفصال أسفل الظهر عن المسند في الأسفل.', 'الدفع بأصابع القدم فيرتفع الكعب.'],
        },
    },
    {
        id: 'hack-squat', ek: '0123', group: 'quads', eq: 'machine', level: 'intermediate',
        primary: ['quads'], secondary: ['glutes'], tier: 1,
        why: { en: 'Deep, stable quad work without balancing the bar', ar: 'عمل عميق وثابت للفخذ دون موازنة البار' },
        reps: [8, 12], unit: 'reps', rest: 150,
        name: { en: 'Hack squat', ar: 'هاك سكوات' },
        steps: {
            en: ['Set the shoulders under the pads with the back flat against the sled.', 'Lower until the thighs pass parallel, keeping the heels down.', 'Drive up without letting the hips shift to one side.'],
            ar: ['ضع الكتفين تحت الوسائد والظهر مستوٍ على المنحدر.', 'أنزل حتى تتجاوز الفخذان التوازي مع بقاء الكعبين على الأرض.', 'ادفع لأعلى دون انحراف الحوض لجانب واحد.'],
        },
        mistakes: {
            en: ['Letting the hips tuck under at the bottom.', 'Half reps with too much weight.'],
            ar: ['انطواء الحوض في الأسفل.', 'أنصاف تكرارات بوزن كبير جداً.'],
        },
    },
    {
        id: 'barbell-lunge', ek: '0128', group: 'quads', eq: 'barbell', level: 'intermediate',
        primary: ['quads'], secondary: ['glutes', 'hams'], tier: 2,
        why: { en: 'Single-leg work that exposes side-to-side differences', ar: 'عمل فردي يكشف الفروق بين الجانبين' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Barbell reverse lunge', ar: 'لانجز خلفي بالبار' },
        steps: {
            en: ['Stand with the bar on the upper back and take a step back.', 'Lower until the back knee is just above the floor, front shin near vertical.', 'Push through the front foot to return to standing.'],
            ar: ['قف والبار على أعلى الظهر ثم خطِ خطوة للخلف.', 'أنزل حتى تقترب ركبة الرجل الخلفية من الأرض والساق الأمامية قريبة من العمودية.', 'ادفع بالقدم الأمامية للعودة للوقوف.'],
        },
        mistakes: {
            en: ['Stepping so short that the front knee shoots far past the toes.', 'Losing balance and letting the torso collapse forward.'],
            ar: ['خطوة قصيرة جداً تدفع الركبة الأمامية بعيداً فوق الأصابع.', 'فقد التوازن وانحناء الجذع للأمام.'],
        },
    },
    {
        id: 'dumbbell-lunge', ek: '0129', group: 'quads', eq: 'dumbbell', level: 'beginner',
        primary: ['quads'], secondary: ['glutes', 'hams'], tier: 2,
        why: { en: 'Easier to learn than the barbell version', ar: 'أسهل في التعلم من نسخة البار' },
        reps: [10, 12], unit: 'reps', rest: 90,
        name: { en: 'Dumbbell reverse lunge', ar: 'لانجز خلفي بالدمبل' },
        steps: {
            en: ['Hold a dumbbell in each hand at the sides.', 'Step back and lower until the back knee is near the floor.', 'Push through the front foot to stand, then alternate.'],
            ar: ['أمسك دمبلاً في كل يد بجانب الجسم.', 'اخطُ للخلف وانزل حتى تقترب ركبة الرجل الخلفية من الأرض.', 'ادفع بالقدم الأمامية للوقوف ثم بدّل.'],
        },
        mistakes: {
            en: ['Leaning the torso forward to make it easier.', 'Rushing so the knee wobbles inward.'],
            ar: ['ميل الجذع للأمام لتسهيل الحركة.', 'السرعة بحيث تنطبق الركبة للداخل.'],
        },
    },
    {
        id: 'leg-extension', ek: '0142', group: 'quads', eq: 'machine', level: 'beginner',
        primary: ['quads'], secondary: [], tier: 2,
        why: { en: 'Isolates the quads with almost no fatigue elsewhere', ar: 'يعزل الفخذ الأمامي بإجهاد قليل في باقي الجسم' },
        reps: [12, 20], unit: 'reps', rest: 60,
        name: { en: 'Leg extension', ar: 'ليج إكستنشن' },
        steps: {
            en: ['Sit with the knees lined up with the machine pivot and the pad on the shins.', 'Straighten the knees and pause briefly at the top.', 'Lower slowly to about 90 degrees without letting the stack slam.'],
            ar: ['اجلس والركبة على خط محور الجهاز والوسادة على الساق.', 'افرد الركبة وتوقف لحظة في الأعلى.', 'أنزل ببطء إلى 90 درجة دون ارتطام الأثقال.'],
        },
        mistakes: {
            en: ['Kicking the weight up with momentum.', 'Lifting the hips off the seat to finish the rep.'],
            ar: ['رفع الوزن بالزخم.', 'رفع الحوض عن المقعد لإكمال التكرار.'],
        },
    },
    {
        id: 'barbell-step-up', ek: '0134', group: 'quads', eq: 'barbell', level: 'intermediate',
        primary: ['quads'], secondary: ['glutes', 'hams'], tier: 2,
        why: { en: 'Trains one leg at a time through a full range', ar: 'يدرب ساقاً واحدة بمدى كامل' },
        reps: [8, 10], unit: 'reps', rest: 120,
        name: { en: 'Barbell step-up', ar: 'ستيب أب بالبار' },
        steps: {
            en: ['Set the bar on the upper back and place one foot on a box at knee height.', 'Step up by driving through the whole foot, without pushing off the back leg.', 'Lower slowly to the floor and repeat on the same side.'],
            ar: ['ضع البار على أعلى الظهر وضع قدماً واحدة على صندوق بارتفاع الركبة.', 'اصعد بالدفع بالقدم كاملة دون مساعدة الرجل الخلفية.', 'أنزل ببطء للأرض وأعد التكرار على نفس الجانب.'],
        },
        mistakes: {
            en: ['Bouncing off the trailing foot.', 'Choosing a box so high that the knee caves in.'],
            ar: ['الارتداد بالقدم الخلفية.', 'اختيار صندوق عالٍ جداً تنطبق عنده الركبة للداخل.'],
        },
    },
    {
        id: 'wide-squat', ek: '0160', group: 'quads', eq: 'barbell', level: 'intermediate',
        primary: ['quads'], secondary: ['glutes', 'hams'], tier: 2,
        why: { en: 'Wider stance shifts some work to the glutes and adductors', ar: 'الوقفة الأعرض تنقل جزءاً من العمل للمؤخرة والعضلات الضامة' },
        reps: [6, 12], unit: 'reps', rest: 150,
        name: { en: 'Wide-stance squat', ar: 'سكوات بوقفة عريضة' },
        steps: {
            en: ['Set the feet wider than shoulder width with the toes turned out.', 'Sit down between the hips, tracking the knees over the toes.', 'Stand up without letting the knees fall inward.'],
            ar: ['اجعل القدمين أعرض من الكتف وأصابع القدم للخارج.', 'انزل بين الحوضين مع تتبع الركبة لاتجاه الأصابع.', 'قف دون انطباق الركبة للداخل.'],
        },
        mistakes: {
            en: ['Forcing depth the hips cannot reach yet.', 'Letting the knees drift inward on the way up.'],
            ar: ['فرض عمق لا يستطيعه الحوض بعد.', 'انحراف الركبة للداخل أثناء الصعود.'],
        },
    },
    {
        id: 'romanian-deadlift', ek: '0118', group: 'hams', eq: 'barbell', level: 'intermediate',
        primary: ['hams'], secondary: ['glutes', 'erectors'], tier: 1,
        why: { en: 'Loads the hamstrings at long length with heavy weight', ar: 'يحمّل الفخذ الخلفي عند طول كبير بأوزان ثقيلة' },
        reps: [6, 10], unit: 'reps', rest: 150,
        name: { en: 'Romanian deadlift', ar: 'رومانيان ديدليفت' },
        steps: {
            en: ['Start standing with the bar at the hips, knees softly bent and fixed.', 'Push the hips back and lower the bar along the thighs until the hamstrings stretch.', 'Return by driving the hips forward, keeping the bar close to the legs.'],
            ar: ['ابدأ واقفاً والبار عند الحوض والركبة مثنية قليلاً وثابتة.', 'ادفع الحوض للخلف وأنزل البار بمحاذاة الفخذ حتى يتمدد الفخذ الخلفي.', 'ارجع بدفع الحوض للأمام مع بقاء البار قريباً من الساق.'],
        },
        mistakes: {
            en: ['Turning it into a squat by bending the knees more each rep.', 'Letting the bar drift away from the legs and rounding the back.'],
            ar: ['تحويله إلى سكوات بزيادة ثني الركبة كل تكرار.', 'ابتعاد البار عن الساق وتقويس الظهر.'],
        },
    },
    {
        id: 'lying-leg-curl', ek: '0117', group: 'hams', eq: 'machine', level: 'beginner',
        primary: ['hams'], secondary: ['calves'], tier: 1,
        why: { en: 'Direct knee-flexion work the hip hinges miss', ar: 'عمل مباشر لثني الركبة لا يقوم به التحميل بالحوض' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Lying leg curl', ar: 'ليج كيرل نائم' },
        steps: {
            en: ['Lie face down with the pad just above the heels and the knees off the bench edge.', 'Curl the heels toward the glutes without lifting the hips.', 'Lower slowly until the knees are almost straight.'],
            ar: ['استلقِ على وجهك والوسادة أعلى الكعب قليلاً والركبة خارج حافة البنش.', 'اسحب الكعب ناحية المؤخرة دون رفع الحوض.', 'أنزل ببطء حتى تقترب الركبة من الاستقامة.'],
        },
        mistakes: {
            en: ['Lifting the hips to cheat the weight up.', 'Letting the weight drop fast on the way down.'],
            ar: ['رفع الحوض لتمرير الوزن.', 'ترك الوزن يهبط بسرعة في النزول.'],
        },
    },
    {
        id: 'seated-leg-curl', ek: '0119', group: 'hams', eq: 'machine', level: 'beginner',
        primary: ['hams'], secondary: ['calves'], tier: 1,
        why: { en: 'Same pattern with the hips flexed, a longer hamstring stretch', ar: 'نفس النمط مع ثني الحوض وتمدد أطول للفخذ الخلفي' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Seated leg curl', ar: 'ليج كيرل جالس' },
        steps: {
            en: ['Sit with the back against the pad and the lap pad locked down.', 'Curl the heels under the seat as far as you can.', 'Return slowly to a near-straight knee.'],
            ar: ['اجلس والظهر على المسند ووسادة الفخذ مثبتة.', 'اسحب الكعب أسفل المقعد لأقصى مدى.', 'ارجع ببطء حتى تقترب الركبة من الاستقامة.'],
        },
        mistakes: {
            en: ['Letting the hips slide forward during the curl.', 'Short, fast reps that skip the stretch.'],
            ar: ['انزلاق الحوض للأمام أثناء السحب.', 'تكرارات قصيرة وسريعة تتجاهل التمدد.'],
        },
    },
    {
        id: 'good-morning', ek: '0101', group: 'hams', eq: 'barbell', level: 'advanced',
        primary: ['hams'], secondary: ['erectors', 'glutes'], tier: 3,
        why: { en: 'Strong hinge but demanding on the lower back', ar: 'حركة قوية لكنها تتطلب أسفل ظهر قوياً' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Barbell good morning', ar: 'جود مورنينج' },
        steps: {
            en: ['Set a light bar on the upper back with the knees softly bent.', 'Hinge the hips back until the torso is near parallel, back flat.', 'Drive the hips forward to stand tall.'],
            ar: ['ضع باراً خفيفاً على أعلى الظهر والركبة مثنية قليلاً.', 'ادفع الحوض للخلف حتى يقترب الجذع من التوازي مع بقاء الظهر مستوياً.', 'ادفع الحوض للأمام للوقوف.'],
        },
        mistakes: {
            en: ['Rounding the back to reach lower.', 'Loading it heavy before the hinge pattern is solid.'],
            ar: ['تقويس الظهر للوصول لأسفل.', 'تحميله بوزن ثقيل قبل إتقان نمط الحوض.'],
        },
    },
    {
        id: 'deadlift', ek: '0099', group: 'hams', eq: 'barbell', level: 'advanced',
        primary: ['erectors'], secondary: ['glutes', 'hams', 'traps', 'forearms'], tier: 2,
        why: { en: 'Whole-body strength with a high fatigue cost', ar: 'قوة للجسم كله مع تكلفة إجهاد عالية' },
        reps: [3, 6], unit: 'reps', rest: 210,
        name: { en: 'Barbell deadlift', ar: 'ديدليفت بالبار' },
        steps: {
            en: ['Set the bar over the mid-foot, shins close, hips between shoulder and knee height.', 'Take the slack out of the bar, brace, and push the floor away.', 'Stand tall, then return the bar by hinging the hips back first.'],
            ar: ['ضع البار فوق منتصف القدم والساق قريبة والحوض بين الكتف والركبة.', 'اسحب فراغ البار وشد البطن ثم ادفع الأرض بعيداً.', 'قف مستقيماً ثم أنزل البار بدفع الحوض للخلف أولاً.'],
        },
        mistakes: {
            en: ['Jerking the bar off the floor with a rounded back.', 'Leaning back at the top instead of standing tall.'],
            ar: ['سحب البار من الأرض بظهر مقوس.', 'الميل للخلف في الأعلى بدلاً من الوقوف المستوي.'],
        },
    },
    {
        id: 'walking-lunge', ek: '0121', group: 'hams', eq: 'dumbbell', level: 'intermediate',
        primary: ['glutes'], secondary: ['quads', 'hams'], tier: 2,
        why: { en: 'Long time under tension with modest load', ar: 'زمن شد طويل بحمل متوسط' },
        reps: [10, 16], unit: 'reps', rest: 90,
        name: { en: 'Walking lunge', ar: 'لانجز متحرك' },
        steps: {
            en: ['Hold dumbbells at the sides and step forward into a lunge.', 'Lower until the back knee is just above the floor.', 'Step through with the back leg into the next lunge.'],
            ar: ['أمسك دمبلين بجانب الجسم واخطُ للأمام إلى وضع اللانجز.', 'أنزل حتى تقترب ركبة الرجل الخلفية من الأرض.', 'مرّر الرجل الخلفية للأمام إلى الخطوة التالية.'],
        },
        mistakes: {
            en: ['Taking tiny steps so the knees take all the load.', 'Letting the front knee travel inward.'],
            ar: ['خطوات صغيرة جداً فتحمل الركبة كل الحمل.', 'انحراف الركبة الأمامية للداخل.'],
        },
    },
    {
        id: 'glute-bridge', ek: '0109', group: 'glutes', eq: 'bodyweight', level: 'beginner',
        primary: ['glutes'], secondary: ['hams'], tier: 2,
        why: { en: 'Easy entry to hip extension, easy to progress to a barbell', ar: 'مدخل سهل لتمديد الحوض وقابل للتطور إلى البار' },
        reps: [12, 20], unit: 'reps', rest: 75,
        name: { en: 'Glute bridge', ar: 'جسر المؤخرة' },
        steps: {
            en: ['Lie on your back with the knees bent and the heels close to the glutes.', 'Drive through the heels and lift the hips until the body is in one line.', 'Pause and squeeze, then lower slowly.'],
            ar: ['استلقِ على ظهرك والركبتان مثنيتان والكعبان قريبان من المؤخرة.', 'ادفع بالكعبين وارفع الحوض حتى يصبح الجسم في خط واحد.', 'توقف واضغط ثم أنزل ببطء.'],
        },
        mistakes: {
            en: ['Overarching the lower back instead of extending the hips.', 'Pushing through the toes so the hamstrings take over.'],
            ar: ['تقويس أسفل الظهر بدلاً من تمديد الحوض.', 'الدفع بأصابع القدم فيتولى الفخذ الخلفي الحركة.'],
        },
    },
    {
        id: 'cable-kickback', ek: '0112', group: 'glutes', eq: 'cable', level: 'beginner',
        primary: ['glutes'], secondary: ['hams'], tier: 3,
        why: { en: 'Short range at the end of hip extension, useful as a finisher', ar: 'مدى قصير في نهاية تمديد الحوض، مفيد كإنهاء' },
        reps: [12, 20], unit: 'reps', rest: 60,
        name: { en: 'Cable glute kickback', ar: 'رف المؤخرة بالكيبل' },
        steps: {
            en: ['Attach an ankle strap to a low pulley and hold the frame.', 'Kick the leg back and up, keeping the torso still.', 'Return slowly without letting the hips rotate.'],
            ar: ['ثبّت حزام الكاحل على بكرة منخفضة وأمسك الجهاز.', 'ارفع الرجل للخلف وللأعلى مع ثبات الجذع.', 'ارجع ببطء دون دوران الحوض.'],
        },
        mistakes: {
            en: ['Arching the back to kick higher.', 'Swinging the leg with momentum.'],
            ar: ['تقويس الظهر للرفع أعلى.', 'تأرجح الرجل بالزخم.'],
        },
    },
    {
        id: 'step-up-dumbbell', ek: '0137', group: 'glutes', eq: 'dumbbell', level: 'beginner',
        primary: ['glutes'], secondary: ['quads', 'hams'], tier: 2,
        why: { en: 'Hip-dominant single-leg work, easy on the spine', ar: 'عمل فردي يغلب عليه الحوض وألطف على العمود الفقري' },
        reps: [10, 12], unit: 'reps', rest: 90,
        name: { en: 'Dumbbell step-up', ar: 'ستيب أب بالدمبل' },
        steps: {
            en: ['Hold dumbbells and place one foot on a knee-height box.', 'Drive through the whole foot to stand up on the box.', 'Lower slowly under control and repeat.'],
            ar: ['أمسك دمبلين وضع قدماً على صندوق بارتفاع الركبة.', 'ادفع بالقدم كاملة للوقوف على الصندوق.', 'أنزل ببطء وتحكم وأعد التكرار.'],
        },
        mistakes: {
            en: ['Pushing off the floor with the trailing foot.', 'Dropping down instead of lowering.'],
            ar: ['الدفع بالقدم الخلفية من الأرض.', 'السقوط بدلاً من النزول المتحكم.'],
        },
    },
    {
        id: 'sumo-squat', ek: '0152', group: 'glutes', eq: 'dumbbell', level: 'beginner',
        primary: ['glutes'], secondary: ['quads', 'hams'], tier: 2,
        why: { en: 'Wide stance with an upright torso, good glute bias', ar: 'وقفة عريضة وجذع مستقيم مع تركيز على المؤخرة' },
        reps: [10, 15], unit: 'reps', rest: 120,
        name: { en: 'Sumo dumbbell squat', ar: 'سكوات سومو بالدمبل' },
        steps: {
            en: ['Hold one dumbbell at the chest with the feet wide and toes out.', 'Squat down between the hips, keeping the chest up.', 'Stand up and squeeze the glutes at the top.'],
            ar: ['أمسك دمبلاً عند الصدر والقدمان عريضتان والأصابع للخارج.', 'انزل بين الحوضين مع الحفاظ على الصدر مرفوعاً.', 'قف واضغط المؤخرة في الأعلى.'],
        },
        mistakes: {
            en: ['Letting the knees collapse inward.', 'Leaning the torso forward so it becomes a back squat.'],
            ar: ['انطباق الركبة للداخل.', 'ميل الجذع للأمام فيتحول إلى سكوات خلفي.'],
        },
    },
    {
        id: 'standing-calf-raise', ek: '0282', group: 'calves', eq: 'machine', level: 'beginner',
        primary: ['calves'], secondary: [], tier: 1,
        why: { en: 'Trains the gastrocnemius with the knee straight', ar: 'يدرب عضلة السمانة والركبة مستقيمة' },
        reps: [10, 15], unit: 'reps', rest: 60,
        name: { en: 'Standing calf raise', ar: 'سمانة واقف' },
        steps: {
            en: ['Stand with the balls of the feet on the platform and the shoulders under the pads.', 'Rise as high as you can onto the toes and pause.', 'Lower until the heels are below the platform for a full stretch.'],
            ar: ['قف على مشط القدم على المنصة والكتفين تحت الوسائد.', 'ارتفع على أطراف الأصابع لأقصى مدى وتوقف.', 'أنزل حتى يهبط الكعب أسفل المنصة لتمدد كامل.'],
        },
        mistakes: {
            en: ['Small, bouncy reps that skip the stretch.', 'Bending the knees to help the lift.'],
            ar: ['تكرارات صغيرة ومرتدة تتجاهل التمدد.', 'ثني الركبة للمساعدة في الرفع.'],
        },
    },
    {
        id: 'seated-calf-raise', ek: '0279', group: 'calves', eq: 'machine', level: 'beginner',
        primary: ['calves'], secondary: [], tier: 1,
        why: { en: 'Bent knee biases the soleus', ar: 'الركبة المثنية تركز على العضلة النعلية' },
        reps: [12, 20], unit: 'reps', rest: 60,
        name: { en: 'Seated calf raise', ar: 'سمانة جالس' },
        steps: {
            en: ['Sit with the pads on the lower thighs and the balls of the feet on the platform.', 'Raise the heels as high as possible and pause.', 'Lower slowly into a full stretch.'],
            ar: ['اجلس والوسائد على أسفل الفخذ ومشط القدم على المنصة.', 'ارفع الكعبين لأقصى ارتفاع وتوقف.', 'أنزل ببطء إلى تمدد كامل.'],
        },
        mistakes: {
            en: ['Bouncing out of the bottom position.', 'Using a range so short that the ankle barely moves.'],
            ar: ['الارتداد من الوضع السفلي.', 'استخدام مدى قصير جداً فلا يتحرك الكاحل تقريباً.'],
        },
    },
    {
        id: 'calf-press', ek: '0273', group: 'calves', eq: 'machine', level: 'beginner',
        primary: ['calves'], secondary: [], tier: 2,
        why: { en: 'Loads the calves heavy with the spine supported', ar: 'يحمّل السمانة بثقل مع دعم العمود الفقري' },
        reps: [12, 20], unit: 'reps', rest: 60,
        name: { en: 'Calf press on the leg press', ar: 'سمانة على جهاز الليج برس' },
        steps: {
            en: ['Set the balls of the feet on the low edge of the platform with straight legs.', 'Press the platform away by pointing the toes.', 'Let the ankles bend back until the calves stretch.'],
            ar: ['ضع مشط القدم على الحافة السفلية للمنصة والساقان مستقيمتان.', 'ادفع المنصة بعيداً بمد أصابع القدم.', 'دع الكاحل ينثني للخلف حتى تتمدد السمانة.'],
        },
        mistakes: {
            en: ['Bending the knees so it becomes a leg press.', 'Bouncing the platform with a heavy load.'],
            ar: ['ثني الركبة فيتحول إلى ليج برس.', 'الارتداد بالمنصة بحمل ثقيل.'],
        },
    },
    {
        id: 'donkey-calf-raise', ek: '0275', group: 'calves', eq: 'bodyweight', level: 'intermediate',
        primary: ['calves'], secondary: [], tier: 2,
        why: { en: 'Long stretch under body weight, easy to add load', ar: 'تمدد طويل بوزن الجسم وسهل إضافة حمل' },
        reps: [12, 20], unit: 'reps', rest: 60,
        name: { en: 'Donkey calf raise', ar: 'سمانة دونكي' },
        steps: {
            en: ['Hinge forward with the hands on a support and the balls of the feet on a step.', 'Rise onto the toes as high as possible.', 'Lower the heels below the step for a full stretch.'],
            ar: ['انحنِ للأمام واليدان على مسند ومشط القدم على درجة.', 'ارتفع على الأصابع لأقصى مدى.', 'أنزل الكعبين أسفل الدرجة لتمدد كامل.'],
        },
        mistakes: {
            en: ['Bending the knees during the raise.', 'Rushing so the stretch is lost.'],
            ar: ['ثني الركبة أثناء الرفع.', 'السرعة حتى يضيع التمدد.'],
        },
    },
    {
        id: 'reverse-curl', ek: '0257', group: 'forearms', eq: 'dumbbell', level: 'beginner',
        primary: ['forearms'], secondary: ['biceps'], tier: 2,
        why: { en: 'Direct work for the wrist extensors and brachioradialis', ar: 'عمل مباشر لباسطات الرسغ والعضدية الكعبرية' },
        reps: [10, 15], unit: 'reps', rest: 60,
        name: { en: 'Reverse curl', ar: 'ريفيرس كيرل' },
        steps: {
            en: ['Hold the dumbbells with the palms facing down.', 'Curl up keeping the wrists straight and firm.', 'Lower slowly without letting the wrists drop.'],
            ar: ['أمسك الدمبل والكفان للأسفل.', 'ارفع مع الحفاظ على الرسغ مستقيماً وثابتاً.', 'أنزل ببطء دون ترك الرسغ يهبط.'],
        },
        mistakes: {
            en: ['Letting the wrists bend back under the load.', 'Using a weight so heavy that the elbows swing forward.'],
            ar: ['انثناء الرسغ للخلف تحت الحمل.', 'استخدام وزن ثقيل يدفع الكوع للأمام.'],
        },
    },
    {
        id: 'zottman-curl', ek: '0251', group: 'forearms', eq: 'dumbbell', level: 'intermediate',
        primary: ['forearms'], secondary: ['biceps'], tier: 2,
        why: { en: 'Trains the flexors and extensors in one set', ar: 'يدرب القابضات والباسطات في مجموعة واحدة' },
        reps: [8, 12], unit: 'reps', rest: 75,
        name: { en: 'Zottman curl', ar: 'زوت مان كيرل' },
        steps: {
            en: ['Curl the dumbbells up with the palms facing up.', 'At the top, rotate the palms to face down.', 'Lower slowly with the palms down, then rotate back at the bottom.'],
            ar: ['ارفع الدمبل والكفان للأعلى.', 'في الأعلى دوّر الكفين للأسفل.', 'أنزل ببطء والكفان للأسفل ثم أعد الدوران في الأسفل.'],
        },
        mistakes: {
            en: ['Rushing the rotation at the top.', 'Using a weight too heavy for the palms-down phase.'],
            ar: ['التعجل في الدوران في الأعلى.', 'استخدام وزن ثقيل جداً لمرحلة الكفين للأسفل.'],
        },
    },
    {
        id: 'reverse-plate-curl', ek: '0241', group: 'forearms', eq: 'other', level: 'beginner',
        primary: ['forearms'], secondary: ['biceps'], tier: 3,
        why: { en: 'Cheap grip work that loads the wrist extensors', ar: 'عمل قبضة بسيط يحمّل باسطات الرسغ' },
        reps: [10, 15], unit: 'reps', rest: 60,
        name: { en: 'Reverse plate curl', ar: 'رف القرص العكسي' },
        steps: {
            en: ['Hold a plate by the edge with the palms facing down.', 'Curl the plate up while keeping the wrists locked.', 'Lower slowly to a full stretch.'],
            ar: ['أمسك القرص من الحافة والكفان للأسفل.', 'ارفع القرص مع تثبيت الرسغين.', 'أنزل ببطء إلى تمدد كامل.'],
        },
        mistakes: {
            en: ['Letting the plate roll out of the fingers.', 'Swinging the elbows forward.'],
            ar: ['ترك القرص ينزلق من الأصابع.', 'تأرجح الكوع للأمام.'],
        },
    },
    {
        id: 'reverse-grip-row', ek: '0026', group: 'forearms', eq: 'barbell', level: 'intermediate',
        primary: ['forearms'], secondary: ['midback', 'biceps'], tier: 2,
        why: { en: 'Heavy grip and forearm loading inside a useful row', ar: 'تحميل قوي للقبضة والساعد داخل سحب مفيد' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Reverse-grip bent-over row', ar: 'سحب أرضي بقبضة سفلية' },
        steps: {
            en: ['Hinge over the bar with the palms facing up and the back flat.', 'Row the bar to the lower ribs, elbows close to the body.', 'Lower until the arms are straight, holding the grip tight.'],
            ar: ['انحنِ فوق البار والكفان للأعلى والظهر مستوٍ.', 'اسحب البار إلى أسفل الأضلاع والكوع قريب من الجسم.', 'أنزل حتى استقامة الذراعين مع قبضة مشدودة.'],
        },
        mistakes: {
            en: ['Letting the bar roll toward the fingertips.', 'Rounding the back to row heavier.'],
            ar: ['انزلاق البار ناحية أطراف الأصابع.', 'تقويس الظهر لسحب وزن أكبر.'],
        },
    },
    {
        id: 'crunch', ek: '0291', group: 'core', eq: 'bodyweight', level: 'beginner',
        primary: ['abs'], secondary: [], tier: 2,
        why: { en: 'Simple flexion work, easy to load with a plate', ar: 'عمل انثناء بسيط وسهل التحميل بقرص' },
        reps: [12, 20], unit: 'reps', rest: 60,
        name: { en: 'Crunch', ar: 'كرنش' },
        steps: {
            en: ['Lie on your back with the knees bent and the hands beside the head.', 'Curl the ribs toward the hips, lifting the shoulder blades only.', 'Lower slowly and keep the lower back on the floor.'],
            ar: ['استلقِ على ظهرك والركبتان مثنيتان واليدان بجانب الرأس.', 'اثنِ الأضلاع ناحية الحوض وارفع لوحي الكتف فقط.', 'أنزل ببطء وأبقِ أسفل الظهر على الأرض.'],
        },
        mistakes: {
            en: ['Pulling on the neck with the hands.', 'Sitting all the way up, which turns it into a hip flexor exercise.'],
            ar: ['سحب الرقبة باليدين.', 'الصعود بالجسم كله فيتحول إلى تمرين قابضات الحوض.'],
        },
    },
    {
        id: 'side-plank', ek: '0113', group: 'core', eq: 'bodyweight', level: 'beginner',
        primary: ['obliques'], secondary: ['abs'], tier: 1,
        why: { en: 'Anti-lateral-flexion work with almost no spinal load', ar: 'عمل مضاد للانثناء الجانبي دون حمل على العمود الفقري' },
        reps: [20, 45], unit: 'sec', rest: 45,
        name: { en: 'Side plank', ar: 'بلانك جانبي' },
        steps: {
            en: ['Lie on one side with the elbow under the shoulder and the feet stacked.', 'Lift the hips until the body is in one line from head to feet.', 'Hold while breathing normally, then switch sides.'],
            ar: ['استلقِ على جانب والكوع تحت الكتف والقدمان متطابقتان.', 'ارفع الحوض حتى يصبح الجسم في خط واحد من الرأس للقدم.', 'ابقَ مع تنفس طبيعي ثم بدّل الجانب.'],
        },
        mistakes: {
            en: ['Letting the hips drop toward the floor.', 'Shrugging the supporting shoulder toward the ear.'],
            ar: ['هبوط الحوض ناحية الأرض.', 'رفع الكتف المسند ناحية الأذن.'],
        },
    },
    {
        id: 'ab-rollout', ek: '0285', group: 'core', eq: 'barbell', level: 'advanced',
        primary: ['abs'], secondary: ['erectors', 'lats'], tier: 2,
        why: { en: 'High anti-extension demand, hard to earn', ar: 'طلب عالٍ مضاد للتمديد، ويحتاج تأهيلاً' },
        reps: [8, 12], unit: 'reps', rest: 90,
        name: { en: 'Barbell rollout', ar: 'رول أوت بالبار' },
        steps: {
            en: ['Kneel with the bar under the shoulders, hands shoulder width.', 'Roll the bar forward as far as you can hold the ribs down.', 'Pull back to the start by using the abs, not the hips.'],
            ar: ['اركع والبار تحت الكتف واليدان بعرض الكتف.', 'دحرج البار للأمام لأقصى مدى مع الحفاظ على الأضلاع للأسفل.', 'اسحب للعودة بالبطن لا بالحوض.'],
        },
        mistakes: {
            en: ['Letting the lower back arch as the bar goes out.', 'Going further than you can control.'],
            ar: ['تقويس أسفل الظهر مع خروج البار.', 'التقدم لأبعد مما تستطيع التحكم فيه.'],
        },
    },
    {
        id: 'cable-crunch', ek: '0288', group: 'core', eq: 'cable', level: 'intermediate',
        primary: ['abs'], secondary: [], tier: 1,
        why: { en: 'Loaded spinal flexion you can progress precisely', ar: 'انثناء محمّل قابل للتقدم بدقة' },
        reps: [10, 15], unit: 'reps', rest: 75,
        name: { en: 'Cable crunch', ar: 'كرنش بالكيبل' },
        steps: {
            en: ['Kneel facing a high pulley and hold the rope beside the head.', 'Curl the ribs toward the hips without pulling with the arms.', 'Return until the torso is upright and repeat.'],
            ar: ['اركع في اتجاه البكرة العالية وأمسك الحبل بجانب الرأس.', 'اثنِ الأضلاع ناحية الحوض دون سحب بالذراعين.', 'ارجع حتى يستقيم الجذع وأعد التكرار.'],
        },
        mistakes: {
            en: ['Hinging at the hips instead of flexing the spine.', 'Pulling the rope with the arms and shoulders.'],
            ar: ['الانثناء من الحوض بدلاً من العمود الفقري.', 'سحب الحبل بالذراعين والكتفين.'],
        },
    },
    {
        id: 'air-bike', ek: '0284', group: 'core', eq: 'bodyweight', level: 'beginner',
        primary: ['abs'], secondary: ['obliques'], tier: 2,
        why: { en: 'Combines flexion and rotation with no equipment', ar: 'يجمع الانثناء والدوران بدون أدوات' },
        reps: [16, 30], unit: 'reps', rest: 45,
        name: { en: 'Air bike', ar: 'دراجة هوائية أرضية' },
        steps: {
            en: ['Lie on your back with the hands beside the head and the legs lifted.', 'Bring one elbow toward the opposite knee while extending the other leg.', 'Alternate sides at a controlled pace.'],
            ar: ['استلقِ على ظهرك واليدان بجانب الرأس والرجلان مرفوعتان.', 'قرّب كوعاً من الركبة المعاكسة مع مد الرجل الأخرى.', 'بدّل الجانبين بإيقاع متحكم.'],
        },
        mistakes: {
            en: ['Pulling the head with the hands.', 'Moving so fast that the ribs never curl.'],
            ar: ['سحب الرأس باليدين.', 'الحركة بسرعة تمنع انثناء الأضلاع.'],
        },
    },
    {
        id: 'leg-raise', ek: '0021', group: 'core', eq: 'bodyweight', level: 'intermediate',
        primary: ['abs'], secondary: ['obliques'], tier: 2,
        why: { en: 'Trains the abs with the hips flexed, good progression to hanging work', ar: 'يدرب البطن مع ثني الحوض وتدرج جيد نحو العمل المعلق' },
        reps: [10, 15], unit: 'reps', rest: 60,
        name: { en: 'Bench leg raise', ar: 'رف الأرجل على البنش' },
        steps: {
            en: ['Lie on a bench and hold the edge behind the head.', 'Raise the legs until the hips are at 90 degrees, curling the pelvis up.', 'Lower slowly without arching the lower back.'],
            ar: ['استلقِ على البنش وأمسك الحافة خلف الرأس.', 'ارفع الرجلين حتى يصبح الحوض بزاوية 90 درجة مع لف الحوض لأعلى.', 'أنزل ببطء دون تقويس أسفل الظهر.'],
        },
        mistakes: {
            en: ['Swinging the legs up with momentum.', 'Letting the lower back arch hard as the legs lower.'],
            ar: ['رفع الرجلين بالزخم.', 'تقويس أسفل الظهر بشدة عند النزول.'],
        },
    },
    {
        id: 'decline-crunch', ek: '0292', group: 'core', eq: 'bodyweight', level: 'intermediate',
        primary: ['abs'], secondary: [], tier: 2,
        why: { en: 'Longer range of flexion against gravity', ar: 'مدى انثناء أطول ضد الجاذبية' },
        reps: [10, 15], unit: 'reps', rest: 60,
        name: { en: 'Decline crunch', ar: 'كرنش على بنش مائل' },
        steps: {
            en: ['Hook the feet on a decline bench and lie back.', 'Curl the ribs toward the hips and lift the shoulder blades.', 'Lower slowly, keeping tension in the abs.'],
            ar: ['ثبّت القدمين على بنش مائل واستلقِ للخلف.', 'اثنِ الأضلاع ناحية الحوض وارفع لوحي الكتف.', 'أنزل ببطء مع بقاء الشد في البطن.'],
        },
        mistakes: {
            en: ['Pulling the neck to sit up.', 'Using a fast tempo with no pause at the top.'],
            ar: ['سحب الرقبة للصعود.', 'إيقاع سريع دون توقف في الأعلى.'],
        },
    },
    {
        id: 'cardio-walk', icon: 'walk', group: 'cardio', eq: 'machine', level: 'beginner',
        primary: ['conditioning'], secondary: [], tier: 1,
        why: { en: 'Lowest-fatigue cardio, the default for Zone 2 volume', ar: 'أقل كارديو إجهاداً وهو الأساس لحجم المنطقة الثانية' },
        reps: [1200, 2700], unit: 'sec', rest: 0,
        name: { en: 'Treadmill walk', ar: 'مشي على المشاية' },
        steps: {
            en: ['Set a pace where you can still speak in short sentences.', 'Keep the incline low to moderate and the posture tall.', 'Log minutes, distance and average heart rate after the session.'],
            ar: ['اضبط سرعة تستطيع معها التحدث بجمل قصيرة.', 'أبقِ الميل منخفضاً إلى متوسط والوضع مستقيماً.', 'سجّل الدقائق والمسافة ومتوسط النبض بعد الجلسة.'],
        },
        mistakes: {
            en: ['Holding the handrails, which lowers the real workload.', 'Going so hard that it stops being low-intensity work.'],
            ar: ['الإمساك بالمقابض مما يقلل الحمل الحقيقي.', 'الشدة العالية حتى يخرج عن كونه جهداً منخفضاً.'],
        },
    },
    {
        id: 'cardio-jog', icon: 'treadmill', group: 'cardio', eq: 'machine', level: 'intermediate',
        primary: ['conditioning'], secondary: [], tier: 2,
        why: { en: 'More cardiovascular stimulus with more impact', ar: 'تحفيز قلبي وعائي أكبر مع صدمات أكثر' },
        reps: [900, 2400], unit: 'sec', rest: 0,
        name: { en: 'Treadmill jog', ar: 'جري خفيف على المشاية' },
        steps: {
            en: ['Warm up with five minutes of walking first.', 'Hold a pace you could sustain for a conversation, around RPE 5-6.', 'Cool down with three minutes of walking.'],
            ar: ['ابدأ بتسخين خمس دقائق مشي.', 'حافظ على وتيرة تسمح بالحديث، حول مجهود 5-6 من 10.', 'أنهِ بثلاث دقائق مشي للتهدئة.'],
        },
        mistakes: {
            en: ['Sprinting every session and turning cardio into a fatigue source.', 'Increasing weekly volume by more than about 10 percent at a time.'],
            ar: ['الجري السريع في كل جلسة فيصبح الكارديو مصدر إجهاد.', 'زيادة الحجم الأسبوعي بأكثر من 10% في المرة.'],
        },
    },
    {
        id: 'cardio-run', icon: 'run', group: 'cardio', eq: 'machine', level: 'advanced',
        primary: ['conditioning'], secondary: [], tier: 3,
        why: { en: 'High impact and high recovery cost, use deliberately', ar: 'صدمات عالية وتكلفة استشفاء عالية، استخدمه بوعي' },
        reps: [600, 1800], unit: 'sec', rest: 0,
        name: { en: 'Treadmill run', ar: 'جري على المشاية' },
        steps: {
            en: ['Build a base of walking and jogging before hard running.', 'Keep the effort repeatable, and stop when form breaks down.', 'Log distance, pace and average heart rate.'],
            ar: ['ابنِ قاعدة من المشي والجري الخفيف قبل الجري الشديد.', 'أبقِ الجهد قابلاً للتكرار وتوقف عند انهيار الأداء الحركي.', 'سجّل المسافة والوتيرة ومتوسط النبض.'],
        },
        mistakes: {
            en: ['Adding hard running on top of hard leg training in the same days.', 'Ignoring pain that lasts past the session.'],
            ar: ['إضافة جري شديد فوق تدريب أرجل شاق في نفس الأيام.', 'تجاهل ألم يستمر بعد الجلسة.'],
        },
    },
    {
        id: 'cardio-bike', icon: 'bike', group: 'cardio', eq: 'machine', level: 'beginner',
        primary: ['conditioning'], secondary: ['quads'], tier: 1,
        why: { en: 'No impact, easy to hold a steady Zone 2 effort', ar: 'بدون صدمات ويسهل فيه الحفاظ على جهد ثابت' },
        reps: [1200, 3600], unit: 'sec', rest: 0,
        name: { en: 'Stationary bike', ar: 'دراجة ثابتة' },
        steps: {
            en: ['Set the saddle so the knee is almost straight at the bottom of the pedal stroke.', 'Ride at a cadence you can hold while talking in short sentences.', 'Record minutes, resistance or speed, and heart rate.'],
            ar: ['اضبط السرج بحيث تقترب الركبة من الاستقامة في أسفل الدورة.', 'اركب بإيقاع يسمح بالحديث بجمل قصيرة.', 'سجّل الدقائق والمقاومة أو السرعة والنبض.'],
        },
        mistakes: {
            en: ['Setting the saddle too low, which loads the knees.', 'Chasing watts on every ride and losing the low-intensity benefit.'],
            ar: ['خفض السرج كثيراً فيزيد الحمل على الركبة.', 'مطاردة الشدة في كل جلسة وفقد فائدة الجهد المنخفض.'],
        },
    },
    {
        id: 'cardio-row', icon: 'rower', group: 'cardio', eq: 'machine', level: 'intermediate',
        primary: ['conditioning'], secondary: ['midback', 'quads'], tier: 2,
        why: { en: 'Full-body conditioning with a technique cost', ar: 'لياقة للجسم كله مع تكلفة تعلم تقنية' },
        reps: [600, 1800], unit: 'sec', rest: 0,
        name: { en: 'Rowing machine', ar: 'جهاز التجديف' },
        steps: {
            en: ['Drive with the legs first, then swing the torso, then pull the arms.', 'Return in reverse order: arms, torso, legs.', 'Keep the stroke rate steady rather than rushing the recovery.'],
            ar: ['ادفع بالرجلين أولاً ثم حرّك الجذع ثم اسحب الذراعين.', 'ارجع بترتيب معاكس: الذراعان ثم الجذع ثم الرجلان.', 'أبقِ معدل الضربات ثابتاً دون استعجال الرجوع.'],
        },
        mistakes: {
            en: ['Pulling with the arms before the legs drive.', 'Rushing the recovery and shortening the stroke.'],
            ar: ['السحب بالذراعين قبل دفع الرجلين.', 'استعجال الرجوع وتقصير الضربة.'],
        },
    },
    {
        id: 'cardio-elliptical', icon: 'elliptical', group: 'cardio', eq: 'machine', level: 'beginner',
        primary: ['conditioning'], secondary: [], tier: 2,
        why: { en: 'Low impact with an upright posture', ar: 'صدمات منخفضة ووضع مستقيم' },
        reps: [900, 2700], unit: 'sec', rest: 0,
        name: { en: 'Elliptical trainer', ar: 'جهاز الإليبتكال' },
        steps: {
            en: ['Stand tall and hold the moving handles to involve the upper body.', 'Keep a resistance that lets you hold a conversation.', 'Log minutes, resistance level and heart rate.'],
            ar: ['قف مستقيماً وأمسك المقابض المتحركة لمشاركة الجزء العلوي.', 'أبقِ مقاومة تسمح بالحديث.', 'سجّل الدقائق ومستوى المقاومة والنبض.'],
        },
        mistakes: {
            en: ['Leaning on the fixed handles and letting the legs do nothing.', 'Using a resistance so low that the machine does the work.'],
            ar: ['الاتكاء على المقابض الثابتة دون عمل بالأرجل.', 'مقاومة منخفضة جداً فتقوم الآلة بالعمل.'],
        },
    },
    {
        id: 'cardio-stairs', icon: 'stairs', group: 'cardio', eq: 'machine', level: 'intermediate',
        primary: ['conditioning'], secondary: ['quads', 'glutes'], tier: 2,
        why: { en: 'High heart-rate stimulus per minute, harder to recover from', ar: 'تحفيز قلبي عالٍ لكل دقيقة لكن استشفاؤه أصعب' },
        reps: [600, 1500], unit: 'sec', rest: 0,
        name: { en: 'Stair climber', ar: 'جهاز الدرج' },
        steps: {
            en: ['Stand tall and take full steps rather than bouncing on the toes.', 'Keep the hands off the rails for most of the session.', 'Log minutes, level and heart rate.'],
            ar: ['قف مستقيماً وخذ خطوات كاملة بدلاً من الارتداد على الأصابع.', 'أبعد اليدين عن المقابض في معظم الجلسة.', 'سجّل الدقائق والمستوى والنبض.'],
        },
        mistakes: {
            en: ['Hanging on the rails and shifting body weight to the arms.', 'Using it right after heavy squats and expecting full recovery.'],
            ar: ['التعلق بالمقابض ونقل وزن الجسم للذراعين.', 'استخدامه بعد سكوات ثقيل وتوقع استشفاء كامل.'],
        },
    },
    {
        id: 'cardio-rope', icon: 'rope', group: 'cardio', eq: 'other', level: 'intermediate',
        primary: ['conditioning'], secondary: ['calves'], tier: 3,
        why: { en: 'Very time-efficient but high impact and easy to overdo', ar: 'اقتصادي في الوقت لكنه عالي الصدمات وسهل المبالغة' },
        reps: [300, 900], unit: 'sec', rest: 60,
        name: { en: 'Jump rope', ar: 'نط الحبل' },
        steps: {
            en: ['Start with 30-second efforts and 30 seconds of rest.', 'Stay on the balls of the feet with small, quiet jumps.', 'Build total minutes gradually across weeks.'],
            ar: ['ابدأ بفترات 30 ثانية ثم 30 ثانية راحة.', 'ابقَ على مشط القدم بقفزات صغيرة وهادئة.', 'زد إجمالي الدقائق تدريجياً عبر الأسابيع.'],
        },
        mistakes: {
            en: ['Jumping too high and landing hard on the heels.', 'Jumping straight into long sets with no calf preparation.'],
            ar: ['القفز عالياً والهبوط بقوة على الكعب.', 'البدء بمجموعات طويلة دون تهيئة السمانة.'],
        },
    },
    {
        id: 'cardio-outdoor-walk', icon: 'outdoor', group: 'cardio', eq: 'bodyweight', level: 'beginner',
        primary: ['conditioning'], secondary: [], tier: 1,
        why: { en: 'The easiest way to add low-intensity volume', ar: 'أسهل طريقة لإضافة حجم منخفض الشدة' },
        reps: [1800, 3600], unit: 'sec', rest: 0,
        name: { en: 'Brisk outdoor walk', ar: 'مشي سريع في الخارج' },
        steps: {
            en: ['Walk at a pace that raises breathing but still allows conversation.', 'Aim for a duration you can repeat most days.', 'Log minutes, distance and average heart rate if you track it.'],
            ar: ['امشِ بوتيرة ترفع التنفس لكن تسمح بالحديث.', 'استهدف مدة تستطيع تكرارها معظم الأيام.', 'سجّل الدقائق والمسافة ومتوسط النبض إن تابعته.'],
        },
        mistakes: {
            en: ['Counting a slow stroll as training volume.', 'Adding so much walking that recovery for lifting suffers.'],
            ar: ['احتساب تنزه بطيء كحجم تدريبي.', 'إضافة مشي كثير حتى يتأثر استشفاء الحديد.'],
        },
    },
    {
        id: 'lat-pulldown-overhand', ek: '0096', group: 'back', eq: 'cable', level: 'beginner',
        primary: ['lats'], secondary: ['biceps', 'midback'], tier: 1,
        why: { en: 'Trains the lats with a long range and controlled load', ar: 'يشغّل اللاتس بمدى حركة طويل وحمل متحكم فيه' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Overhand lat pulldown', ar: 'سحب عالي بالبار بقبضة علوية' },
        steps: {
            en: ['Grip the bar slightly wider than shoulder width, palms facing away, and sit with the thighs fixed under the pad.', 'Pull the bar to the upper chest by driving the elbows down, keeping the torso tall and only slightly leaning back.', 'Let the bar rise until the arms are straight and the shoulder blades travel up, then repeat.'],
            ar: ['امسك البار أوسع من عرض الكتفين والكفان للخارج، واجلس والفخذان مثبتان تحت الوسادة.', 'اسحب البار إلى أعلى الصدر بدفع الكوعين لأسفل مع جذع مشدود وميل بسيط للخلف.', 'اترك البار يصعد حتى تستقيم الذراعان وتتحرك لوحتا الكتف لأعلى، ثم كرر.'],
        },
        mistakes: {
            en: ['Pulling behind the neck, which forces the shoulders into an awkward position.', 'Using body swing and a big backward lean to move weight the lats cannot hold.'],
            ar: ['السحب خلف الرقبة فيضع الكتفين في وضع غير مريح.', 'استخدام تأرجح الجسم والميل الكبير للخلف لتحريك وزن لا يتحمله اللاتس.'],
        },
    },
    {
        id: 'incline-dumbbell-press', ek: '0080', group: 'chest', eq: 'dumbbell', level: 'beginner',
        primary: ['pecs'], secondary: ['frontdelts', 'triceps'], tier: 1,
        why: { en: 'Loads the upper chest with a free path for the shoulders', ar: 'يحمّل أعلى الصدر بمسار حر للكتفين' },
        reps: [8, 12], unit: 'reps', rest: 150,
        name: { en: 'Incline dumbbell press', ar: 'بنش مائل بالدمبل' },
        steps: {
            en: ['Set the bench to 15-30 degrees and start with the dumbbells at the upper chest, palms forward.', 'Press up and slightly inward until the arms are straight over the upper chest.', 'Lower under control until you feel a stretch across the chest, keeping the elbows under the wrists.'],
            ar: ['اضبط البنش على 15-30 درجة وابدأ والدمبل عند أعلى الصدر والكفان للأمام.', 'ادفع لأعلى وللداخل قليلاً حتى تستقيم الذراعان فوق أعلى الصدر.', 'أنزل بتحكم حتى تشعر بشد في الصدر مع بقاء الكوع تحت الرسغ.'],
        },
        mistakes: {
            en: ['Setting the incline so steep that the front delts take over.', 'Letting the dumbbells drift toward the neck instead of over the upper chest.'],
            ar: ['رفع زاوية الميل كثيراً فيتولى الكتف الأمامي الحمل.', 'انحراف الدمبل ناحية الرقبة بدلاً من أعلى الصدر.'],
        },
    },
    {
        id: 'one-arm-dumbbell-row', ek: '0026', group: 'back', eq: 'dumbbell', level: 'beginner',
        primary: ['lats', 'midback'], secondary: ['biceps', 'reardelts'], tier: 1,
        why: { en: 'One side at a time with support, easy on the lower back', ar: 'جانب واحد في كل مرة مع دعم، ولطيف على أسفل الظهر' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'One-arm dumbbell row', ar: 'تجديف دمبل بذراع واحدة' },
        steps: {
            en: ['Put one hand and knee on a bench, back flat and the dumbbell hanging under the shoulder. Reps are counted per arm.', 'Pull the dumbbell toward the hip by driving the elbow back, keeping the torso still.', 'Lower until the arm is straight and the shoulder blade reaches forward, then finish the set on the other arm.'],
            ar: ['ضع يداً ورُكبة على البنش والظهر مستوٍ والدمبل معلق تحت الكتف. العدّات تُحسب لكل ذراع.', 'اسحب الدمبل ناحية الحوض بدفع الكوع للخلف مع ثبات الجذع.', 'أنزل حتى تستقيم الذراع وتتحرك لوحة الكتف للأمام، ثم أكمل المجموعة بالذراع الأخرى.'],
        },
        mistakes: {
            en: ['Rotating the torso to heave the weight up.', 'Shrugging the shoulder toward the ear instead of pulling the elbow back.'],
            ar: ['تدوير الجذع لرفع الوزن بالتهويد.', 'رفع الكتف ناحية الأذن بدلاً من سحب الكوع للخلف.'],
        },
    },
    {
        id: 'pec-deck', ek: '0056', group: 'chest', eq: 'machine', level: 'beginner',
        primary: ['pecs'], secondary: ['frontdelts'], tier: 2,
        why: { en: 'Fixed arc that isolates the chest without balancing', ar: 'مسار ثابت يعزل الصدر دون حاجة لموازنة' },
        reps: [10, 15], unit: 'reps', rest: 90,
        name: { en: 'Pec deck', ar: 'فراشة جهاز' },
        steps: {
            en: ['Set the seat so the handles sit at chest height, elbows slightly bent and fixed.', 'Bring the pads together by squeezing the chest, without shrugging the shoulders.', 'Open slowly until the chest stretches, then repeat.'],
            ar: ['اضبط المقعد حتى تكون المقابض في مستوى الصدر والكوع مثنياً قليلاً وثابتاً.', 'قرّب الوسادتين بضم الصدر دون رفع الكتفين.', 'افتح ببطء حتى يتمدد الصدر، ثم كرر.'],
        },
        mistakes: {
            en: ['Letting the shoulders roll forward at the squeeze.', 'Opening the arms far past a comfortable chest stretch.'],
            ar: ['تدوير الكتفين للأمام عند الضم.', 'فتح الذراعين أبعد من شد مريح في الصدر.'],
        },
    },
    {
        id: 'barbell-hip-thrust', ek: '0109', group: 'glutes', eq: 'barbell', level: 'intermediate',
        primary: ['glutes'], secondary: ['hams', 'core'], tier: 1,
        why: { en: 'The strongest hip extension you can load safely', ar: 'أقوى دفع للحوض يمكن تحميله بأمان' },
        reps: [8, 12], unit: 'reps', rest: 150,
        name: { en: 'Barbell hip thrust', ar: 'دفع الحوض بالبار' },
        steps: {
            en: ['Sit with the upper back on a bench and the bar over the hips, feet flat and shoulder width.', 'Drive the hips up until the torso and thighs form a straight line, chin tucked and ribs down.', 'Lower until the hips are just short of the floor, then repeat.'],
            ar: ['اجلس وأعلى ظهرك على البنش والبار فوق الحوض والقدمان مستويتان بعرض الكتف.', 'ادفع الحوض لأعلى حتى يصبح الجذع والفخذان في خط مستقيم مع ذقن مضموم وأضلاع لأسفل.', 'أنزل حتى يقترب الحوض من الأرض دون ملامستها، ثم كرر.'],
        },
        mistakes: {
            en: ['Arching the lower back at the top instead of squeezing the glutes.', 'Pushing through the toes and losing the whole foot on the floor.'],
            ar: ['تقويس أسفل الظهر في الأعلى بدلاً من ضم المؤخرة.', 'الدفع بأطراف القدمين وفقدان ثبات القدم كاملة.'],
        },
    },
    {
        id: 'bulgarian-split-squat', ek: '0129', group: 'quads', eq: 'dumbbell', level: 'intermediate',
        primary: ['quads', 'glutes'], secondary: ['hams', 'core'], tier: 2,
        why: { en: 'One leg at a time builds strength and balance with light load', ar: 'رجل واحدة في كل مرة تبني القوة والتوازن بحمل خفيف' },
        reps: [8, 12], unit: 'reps', rest: 120,
        name: { en: 'Bulgarian split squat', ar: 'سكوات بلغاري' },
        steps: {
            en: ['Stand about a step in front of a bench and place the top of the back foot on it. Reps are counted per leg; add weight only when balance is solid.', 'Lower straight down until the front thigh is close to parallel, keeping most of the weight on the front foot.', 'Drive up through the front foot without letting the knee cave inward.'],
            ar: ['قف على مسافة خطوة من البنش وضع ظهر القدم الخلفية عليه. العدّات تُحسب لكل رجل، وأضف وزناً بعد ثبات التوازن.', 'أنزل لأسفل مباشرة حتى يقترب الفخذ الأمامي من الموازاة مع بقاء معظم الوزن على القدم الأمامية.', 'اصعد بدفع القدم الأمامية دون أن تدخل الركبة للداخل.'],
        },
        mistakes: {
            en: ['Standing too close to the bench, which jams the front knee.', 'Loading heavy before the balance is reliable.'],
            ar: ['الوقوف قريباً جداً من البنش فيُضغط على الركبة الأمامية.', 'زيادة الوزن قبل ثبات التوازن.'],
        },
    },
    {
        id: 'bodyweight-squat', ek: '0130', group: 'quads', eq: 'bodyweight', level: 'beginner',
        primary: ['quads'], secondary: ['glutes', 'core'], tier: 2,
        why: { en: 'Teaches the squat pattern with no equipment at all', ar: 'يعلّم حركة السكوات بدون أي معدات' },
        reps: [12, 20], unit: 'reps', rest: 75,
        name: { en: 'Bodyweight squat', ar: 'سكوات بوزن الجسم' },
        steps: {
            en: ['Stand with feet shoulder width, toes slightly out, arms forward for balance.', 'Sit down and back until the thighs are near parallel, knees tracking over the toes.', 'Stand up by pushing the floor away and finishing tall.'],
            ar: ['قف والقدمان بعرض الكتف وأصابع القدم للخارج قليلاً والذراعان للأمام للتوازن.', 'انزل للخلف ولأسفل حتى يقترب الفخذ من الموازاة والركبة في اتجاه أصابع القدم.', 'اصعد بدفع الأرض بعيداً وانتهِ واقفاً مستقيماً.'],
        },
        mistakes: {
            en: ['Letting the heels lift off the floor.', 'Rushing the reps until depth disappears.'],
            ar: ['رفع الكعبين عن الأرض.', 'التسريع حتى يختفي عمق الحركة.'],
        },
    },
    {
        id: 'forearm-plank', icon: 'plank', group: 'core', eq: 'bodyweight', level: 'beginner',
        primary: ['abs'], secondary: ['obliques', 'glutes'], tier: 1,
        why: { en: 'Trains the trunk to resist extension under body weight', ar: 'يدرّب الجذع على مقاومة التمدد بوزن الجسم' },
        reps: [30, 60], unit: 'sec', rest: 60,
        name: { en: 'Forearm plank', ar: 'بلانك أمامي' },
        steps: {
            en: ['Rest on the forearms and toes, elbows under the shoulders.', 'Squeeze the glutes and pull the ribs down so the body is one straight line from head to heels.', 'Hold for the logged seconds and breathe; the set ends when the hips drop or the lower back sags.'],
            ar: ['ارتكز على الساعدين وأطراف القدمين والكوع تحت الكتف.', 'اضمم المؤخرة واسحب الأضلاع لأسفل حتى يصبح الجسم خطاً مستقيماً من الرأس للكعب.', 'اثبت للثواني المسجلة وتنفس؛ تنتهي المجموعة عند هبوط الحوض أو تقويس أسفل الظهر.'],
        },
        mistakes: {
            en: ['Letting the hips sag and the lower back arch.', 'Holding the breath to buy extra seconds.'],
            ar: ['ترك الحوض يهبط وتقويس أسفل الظهر.', 'حبس النفس لكسب ثوانٍ إضافية.'],
        },
    },
    {
        id: 'incline-push-up', ek: '0077', group: 'chest', eq: 'bodyweight', level: 'beginner',
        primary: ['pecs'], secondary: ['triceps', 'frontdelts'], tier: 2,
        why: { en: 'A push-up you can do with good form before floor push-ups', ar: 'ضغط يمكنك أداؤه بشكل صحيح قبل ضغط الأرض' },
        reps: [8, 15], unit: 'reps', rest: 90,
        name: { en: 'Incline push-up', ar: 'ضغط مائل' },
        steps: {
            en: ['Place both hands on a stable raised surface, a little wider than the shoulders, and walk the feet back.', 'Lower the chest to the surface with the body in one line and the elbows about 45 degrees from the torso.', 'Press back up without letting the hips sag.'],
            ar: ['ضع الكفين على سطح مرتفع ثابت أوسع قليلاً من الكتفين وارجع بالقدمين للخلف.', 'أنزل الصدر ناحية السطح والجسم في خط واحد والكوع بزاوية 45 درجة عن الجذع.', 'ادفع لأعلى دون ترك الحوض يهبط.'],
        },
        mistakes: {
            en: ['Using a surface that slides or tips.', 'Only moving the head toward the surface instead of the chest.'],
            ar: ['استخدام سطح ينزلق أو يتأرجح.', 'تحريك الرأس فقط ناحية السطح بدلاً من الصدر.'],
        },
    },
    {
        id: 'goblet-squat', ek: '0130', group: 'quads', eq: 'dumbbell', level: 'beginner',
        primary: ['quads', 'glutes'], secondary: ['core'], tier: 1,
        why: { en: 'A front-loaded squat that teaches depth with light weight', ar: 'سكوات أمامي يعلّم العمق بوزن خفيف' },
        reps: [10, 15], unit: 'reps', rest: 105,
        name: { en: 'Goblet squat', ar: 'جوبلت سكوات' },
        steps: {
            en: ['Hold one dumbbell or kettlebell at chest height with both hands, elbows tucked.', 'Squat down between the knees, keeping the chest tall and the heels down.', 'Stand up and finish with the ribs stacked over the hips.'],
            ar: ['امسك دمبلاً واحداً أو كيتل بل عند الصدر بكلتا اليدين والكوع مضموم.', 'انزل بين الركبتين مع صدر مرفوع وكعبين ثابتين على الأرض.', 'اصعد وانتهِ والأضلاع فوق الحوض.'],
        },
        mistakes: {
            en: ['Letting the weight pull the chest down.', 'Letting the knees collapse inward at the bottom.'],
            ar: ['ترك الوزن يسحب الصدر لأسفل.', 'دخول الركبتين للداخل في أسفل الحركة.'],
        },
    },
];

export const EX_BY_ID: Record<string, Exercise> = EXERCISES.reduce<Record<string, Exercise>>((acc, e) => { acc[e.id] = e; return acc; }, {});

export function exerciseName(id: string, lang: 'en' | 'ar'): string {
    const e = EX_BY_ID[id];
    if (!e) return id;
    return lang === 'ar' ? e.name.ar : e.name.en;
}
