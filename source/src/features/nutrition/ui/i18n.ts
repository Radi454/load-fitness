/* Nutrition UI strings (plan §2, §4).
 *
 * Path C owns this file. It is deliberately separate from the app's i18n.ts so
 * the nutrition screens can be translated, reviewed and merged on their own
 * branch without touching the workout strings.
 *
 * Rules this file keeps:
 * - Every number is rendered with Latin digits 0-9 (see format.ts); the strings
 *   here only carry the units and the words around them.
 * - Arabic is Egyptian, the same register the rest of LOAD uses. */
import type { Lang } from '../../../lib/types';
import { T as APP_DICT } from '../../../i18n';

type Row = [string, string];

const T: Record<string, Row> = {
    /* ---- the card on the day screen ---- */
    cardKicker: ['Nutrition', 'التغذية'],
    caloriesToday: ['Calories today', 'سعرات اليوم'],
    kcalWord: ['kcal', 'سعرة'],
    ofTargetWord: ['of', 'من'],
    noTarget: ['No target set', 'من غير هدف'],
    setTargetHint: ['set one in settings', 'تحدده من الإعدادات'],
    addFood: ['Add food', 'أضف أكل'],
    remainingKcal: ['kcal left', 'سعرة متبقية'],
    kcalEaten: ['kcal eaten', 'سعرة متناولة'],
    setTargetNow: ['Set a target', 'حدد هدف'],
    targetPromptH: ['No calorie target yet', 'لسه مفيش هدف سعرات'],
    targetPromptB: ['The ring shows what is left of the day. Set a target and it counts down from there; it is optional and you can log without it.', 'الحلقة بتقول لك فاضل لك قد إيه في اليوم. حدد هدف وهي تعد من عنده، وهو اختياري وتقدر تسجّل من غيره.'],
    targetSaved: ['Target saved', 'الهدف اتحفظ'],
    mealsSection: ['Meals', 'الوجبات'],
    openMeal: ['Open the meal', 'افتح الوجبة'],
    mealDetailTitle: ['Meal details', 'تفاصيل الوجبة'],
    ingredients: ['Ingredients', 'المكونات'],
    mealNutrients: ['In this meal', 'في الوجبة دي'],
    openEntry: ['Show its values', 'اعرض قيمه'],
    hideEntry: ['Hide its values', 'اخفي قيمه'],
    overBy: ['Over your target by', 'زيادة عن هدفك بـ'],
    addFirstMeal: ['Add your first meal', 'أضف أول أكلة'],
    openLog: ['Open the day log', 'افتح سجل اليوم'],
    cardEmptyHint: ['Nothing logged today yet.', 'مفيش حاجة مسجّلة النهارده.'],
    cardNoTargetHint: ['You can log without a target.', 'تقدر تسجّل من غير هدف.'],
    targetProgress: ['of your target', 'من هدفك'],
    overTarget: ['over your target', 'زيادة عن هدفك'],

    /* ---- settings ---- */
    showCard: ['Show nutrition on Today', 'أظهر التغذية في اليوم'],
    showCardHint: ['The log stays either way, this only hides the card on Today', 'السجل بيفضل زي ما هو، ده بيخفي البطاقة بس من اليوم'],
    targetTitle: ['Daily calorie target', 'هدف السعرات اليومي'],
    targetHint: ['Optional. It is never reduced by a workout or cardio.', 'اختياري. مش بيتخصم منه تمرين ولا كارديو.'],
    targetPlaceholder: ['For example 2000', 'مثال 2000'],
    setTarget: ['Set a target', 'حدد هدف'],
    changeTarget: ['Change', 'تغيير'],
    clearTarget: ['Remove the target', 'امسح الهدف'],
    exportTitle: ['Export nutrition data', 'صدّر بيانات التغذية'],
    exportHint: ['A file you can keep.', 'ملف تحتفظ بيه.'],
    exportAction: ['Export', 'صدّر'],
    exported: ['Saved {file}', 'اتحفظ {file}'],
    exportFailed: ['Could not export. Nothing was saved.', 'مقدرناش نصدّر. مفيش حاجة اتحفظت.'],
    eraseTitle: ['Erase nutrition data', 'امسح بيانات التغذية'],
    eraseAction: ['Erase', 'امسح'],
    eraseWhat: ['This removes your food log, your saved meals and your calorie target.', 'هيمسح سجل الأكل والوجبات المحفوظة وهدف السعرات.'],
    eraseKeeps: ['Your workouts and training history are not touched.', 'تمارينك وتاريخ تدريبك مش هيتلمسوا.'],
    eraseConfirm: ['Erase the food log, saved meals and target', 'امسح سجل الأكل والوجبات المحفوظة والهدف'],
    eraseDone: ['Nutrition data erased. Your training is untouched.', 'بيانات التغذية اتمسحت. تمارينك زي ما هي.'],
    eraseFailed: ['Could not erase. Try again, and reload the page if the log still shows.', 'مقدرناش نمسح. جرّب تاني، واعمل تحديث للصفحة لو السجل لسه ظاهر.'],
    saved: ['Saved', 'تم الحفظ'],
    save: ['Save', 'حفظ'],

    /* ---- the day log ---- */
    logTitle: ['Food log', 'سجل الأكل'],
    back: ['Back', 'رجوع'],
    today: ['Today', 'النهارده'],
    yesterday: ['Yesterday', 'أمبارح'],
    tomorrow: ['Tomorrow', 'بكرة'],
    prevDay: ['Previous day', 'اليوم السابق'],
    nextDay: ['Next day', 'اليوم التالي'],
    pickDate: ['Pick a date', 'اختار تاريخ'],
    daySummary: ['Day summary', 'ملخص اليوم'],
    details: ['Details', 'التفاصيل'],
    noEntries: ['Nothing logged on this day.', 'مفيش إدخالات في اليوم ده.'],
    noEntriesHint: ['Search a food, or add one from a label.', 'ابحث عن صنف، أو أضفه من الملصق.'],
    addToMeal: ['Add', 'أضف'],
    emptyMeal: ['Nothing here', 'مفيش حاجة'],
    itemsCount: ['items', 'أصناف'],
    foodsCount: ['foods', 'أطعمة'],
    mealsCount: ['meals', 'وجبات'],
    missingInFoods: ['The value is missing in {a} of {b} foods', 'القيمة ناقصة في {a} من {b} أطعمة'],
    missingValue: ['Value missing', 'القيمة ناقصة'],
    repeatFromPast: ['Repeat from a past day', 'كرّر من يوم سابق'],
    repeatTitle: ['Repeat from a past day', 'كرّر من يوم سابق'],
    repeatMeal: ['Repeat the whole meal', 'كرّر الوجبة كلها'],
    repeatItem: ['Add this item', 'ضيف الصنف ده'],
    repeatInto: ['Will be logged in', 'هيتسجل في'],
    chooseTargetMeal: ['Which meal should the copy go into?', 'النسخة تروح لوجبة إيه؟'],
    pickMealFirst: ['Pick the meal first. Nothing is written until you do.', 'اختار الوجبة الأول. مفيش حاجة بتتكتب قبل كده.'],
    repeatNothing: ['No entries on that day.', 'مفيش إدخالات في اليوم ده.'],
    repeatHint: ['Change any amount before the copy is written.', 'غيّر أي كمية قبل ما النسخة تتكتب.'],
    repeatChanged: ['amounts changed for the copy', 'كميات اتغيّرت في النسخة'],
    saveMeal: ['Save this meal', 'احفظ الوجبة دي'],
    saveMealTitle: ['Save the meal', 'احفظ الوجبة'],
    saveMealHint: ['Give it a name you will recognise, like your usual breakfast.', 'سمّيها باسم تعرفه، زي فطاري المعتاد.'],
    saveMealName: ['Meal name', 'اسم الوجبة'],
    savedMeals: ['Saved meals', 'وجبات محفوظة'],
    savedMealsEmpty: ['No saved meals yet.', 'مفيش وجبات محفوظة لسه.'],
    savedMealsHint: ['Save a meal from the log, then log it again in one tap.', 'احفظ وجبة من السجل، وسجّلها تاني بضغطة.'],
    logSavedMeal: ['Log it', 'سجّلها'],
    reviewQuantities: ['Review the quantities', 'راجع الكميات'],
    reviewHint: ['Change any quantity before it is logged.', 'غيّر أي كمية قبل ما تتسجل.'],
    deleteSavedMeal: ['Delete', 'احذف'],
    editQuantity: ['Quantity', 'الكمية'],
    moveEntry: ['Move', 'نقل'],
    deleteEntry: ['Delete', 'احذف'],
    moveTitle: ['Move the entry', 'انقل الإدخال'],
    moveToMeal: ['Meal', 'الوجبة'],
    moveToDate: ['Date', 'التاريخ'],
    moveConfirm: ['Move it', 'انقله'],
    quantityTitle: ['Quantity', 'الكمية'],
    applyQuantity: ['Save the quantity', 'احفظ الكمية'],
    deleted: ['Deleted from the log', 'اتحذفت من السجل'],
    undo: ['Undo', 'تراجع'],
    restored: ['Back in the log', 'رجعت للسجل'],
    added: ['Added', 'اتضاف'],
    loggedMeal: ['The meal is logged', 'الوجبة اتسجلت'],
    gramsOnly: ['This food changed in the catalog, so only grams can be edited.', 'الصنف اتغيّر في الكتالوج، فتقدر تعدّل الجرامات بس.'],

    /* ---- meals ---- */
    mealBreakfast: ['Breakfast', 'فطار'],
    mealLunch: ['Lunch', 'غدا'],
    mealDinner: ['Dinner', 'عشا'],
    mealSnack: ['Snack', 'سناك'],
    nearestMeal: ['Nearest meal', 'أقرب وجبة'],

    /* ---- add food ---- */
    addTitle: ['Add food', 'أضف أكل'],
    searchLabel: ['Search foods', 'ابحث في الأكل'],
    searchPlaceholder: ['Arabic, English, or how you say it', 'بالعربي أو الإنجليزي أو زي ما بتقولها'],
    searchHint: ['Try «عيش», «فول», «rice» or a brand name.', 'جرّب «عيش» أو «فول» أو «rice» أو اسم ماركة.'],
    recent: ['Recent', 'الأخيرة'],
    searchResults: ['Results', 'النتايج'],
    noResults: ['No food matches that.', 'مفيش صنف مطابق.'],
    noResultsHint: ['Add it from a label, or log the calories only.', 'ضيفه من الملصق، أو سجّل السعرات بس.'],
    searchFailed: ['The search did not work.', 'البحث مشتغلش.'],
    retry: ['Try again', 'حاول تاني'],
    loading: ['Loading…', 'بيحمّل…'],
    addFromLabel: ['Add from a label', 'أضف من الملصق'],
    caloriesOnly: ['Calories only', 'سعرات فقط'],
    /* §2.1: the way out of a search that found nothing, and the same way in when
       the results are close but not the food the person has. */
    addNewFoodCta: ['Can\u2019t find it? Add a new food', 'مش لاقي الصنف؟ أضف صنف جديد'],
    addNewFood: ['Add a new food', 'أضف صنف جديد'],
    addNewFoodHint: ['The name you searched is filled in, and you can change it.', 'اسم البحث متكتوب في النموذج، وتقدر تغيّره.'],
    myFoods: ['My foods', 'أصنافي'],
    per: ['per', 'لكل'],
    per100: ['100 g', '100 جم'],
    per100ml: ['100 ml', '100 مل'],
    prepRaw: ['Raw', 'نيّ'],
    prepCooked: ['Cooked', 'مطبوخ'],
    prepUnspecified: ['Preparation not stated', 'التحضير غير مذكور'],
    statusAnalyzed: ['Analyzed', 'محلل'],
    statusLabel: ['Label', 'ملصق'],
    statusRecipe: ['Recipe estimate', 'تقدير وصفة'],
    statusManual: ['Entered by you', 'إدخال يدوي'],
    brand: ['Brand', 'الماركة'],
    sourceLine: ['Source', 'المصدر'],
    chooseQuantity: ['How much did you eat?', 'أكلت قد إيه؟'],
    unitField: ['Unit', 'الوحدة'],
    unitGrams: ['Grams', 'جرام'],
    unitVolume: ['Millilitres', 'مليلتر'],
    unitPortion: ['Portions', 'حصص'],
    portionNoAmount: ['No documented weight for this portion', 'الحصة دي مالهاش وزن موثّق'],
    portionNoAmountHint: ['Enter grams instead. {app} never guesses a cup weight.', 'سجّل بالجرامات. {app} مش بيخمّن وزن الكوب.'],
    previewTitle: ['Before you save', 'قبل الحفظ'],
    saveToLog: ['Add to the log', 'أضف للسجل'],
    energyEstimated: ['Calories estimated from the macros (4/4/9)', 'السعرات تقدير من الماكروز (4/4/9)'],
    energyMissing: ['No calorie value for this food', 'مفيش قيمة سعرات للصنف ده'],
    macroMissingNote: ['Missing in this food:', 'ناقص في الصنف ده:'],
    allKnown: ['All the values we show are known.', 'كل القيم اللي بنعرضها متوفرة.'],

    /* ---- the meal being built (§3) ---- */
    mealInProgress: ['In this meal', 'في الوجبة دي'],
    mealSoFar: ['Meal so far', 'مجموع الوجبة'],
    addAndContinue: ['Add and add another', 'أضف وكمّل'],
    finishAdding: ['Done', 'خلصت'],
    stagedEmpty: ['Nothing added yet.', 'لسه مفيش حاجة اتضافت.'],
    editStaged: ['Change', 'تعديل'],
    removeStaged: ['Remove', 'شيل'],
    totalIncomplete: ['Some items have no calorie value, so the total is incomplete.', 'في أصناف من غير قيمة سعرات، فالمجموع ناقص.'],
    loggingInto: ['Logging into', 'هيتسجل في'],
    stagedSaved: ['Added to the meal', 'اتضاف للوجبة'],
    traySaved: ['The meal is saved', 'الوجبة اتحفظت'],
    noFixedLimit: ['Add as many items as the meal needs.', 'ضيف قد ما الوجبة محتاجة أصناف.'],
    removedFromMeal: ['taken out of this copy', 'اتشالوا من النسخة دي'],

    /* ---- home recipe (§3) ---- */
    saveAsRecipe: ['Save these as a home recipe', 'احفظ دول وصفة بيتية'],
    recipeTitle: ['Home recipe', 'وصفة بيتية'],
    recipeHint: ['Give the dish a name and check what it weighed. {app} works out one serving from the ingredients.', 'سمّي الأكلة وراجع وزنها. {app} بيحسب الحصة من المكونات.'],
    recipeName: ['Dish name', 'اسم الأكلة'],
    recipeIngredients: ['Ingredients', 'المكونات'],
    cookedWeight: ['What the dish weighed when it was done (g)', 'وزن الناتج المطبوخ (جم)'],
    cookedWeightFromIngredients: ['This is the ingredients added up. Weigh the finished dish for a closer serving.', 'ده مجموع المكونات. زِن الأكلة بعد الطبخ لو عايز حصة أدق.'],
    cookedWeightGiven: ['The weight you typed is the one the servings are cut from.', 'الوزن اللي كتبته هو اللي الحصص بتتقسم عليه.'],
    servingsCount: ['Servings', 'عدد الحصص'],
    perServing: ['One serving', 'الحصة الواحدة'],
    servingIs: ['A serving is {g} g of the dish.', 'الحصة {g} جم من الأكلة.'],
    recipeWholeDish: ['The whole dish', 'الأكلة كلها'],
    recipeNeedsGrams: ['A recipe is weighed in grams, so a drink measured in millilitres cannot go in.', 'الوصفة بالجرام، فمشروب بالمليلتر ماينفعش يكون مكوّن.'],
    recipeNeedsItems: ['Add at least one ingredient first.', 'ضيف مكوّن واحد على الأقل الأول.'],
    recipeSaved: ['Saved in my foods as a recipe', 'اتحفظت في أصنافي كوصفة'],
    recipeServingStaged: ['One serving of the recipe is in the meal instead of its ingredients.', 'حصة من الوصفة بقت في الوجبة بدل مكوناتها.'],
    recipeNameRequired: ['Give the dish a name.', 'اكتب اسم للأكلة.'],
    recipeWeightInvalid: ['Type the weight in grams, greater than zero.', 'اكتب الوزن بالجرام، أكبر من صفر.'],
    recipeServingsInvalid: ['Type a whole number of servings, one or more.', 'اكتب عدد حصص صحيح، واحد أو أكتر.'],

    /* ---- manual entry ---- */
    labelTitle: ['Add from a label', 'أضف من الملصق'],
    labelHint: ['Type what the label says. It is saved as your own food.', 'اكتب اللي على الملصق. بيتحفظ كصنف بتاعك.'],
    /* §2.3: the amount the label is for is not the amount eaten. */
    labelBasisTitle: ['The label numbers are for', 'أرقام الملصق محسوبة على'],
    basisPer100: ['100 g / 100 ml', 'لكل 100 جم / 100 مل'],
    basisPortion: ['One portion on the label', 'حصة على الملصق'],
    eatenAmount: ['How much you ate', 'أكلت قد إيه'],
    eatenScaled: ['Your entry is {eaten} of the {label} on the label, so it carries that share of the values.', 'إدخالك {eaten} من {label} اللي على الملصق، فبياخد نفس النسبة من القيم.'],
    brandOptional: ['Brand (optional)', 'الماركة (اختياري)'],
    moreValues: ['More values', 'قيم إضافية'],
    saveAndAddMeal: ['Save and add to the meal', 'احفظ وأضف للوجبة'],
    saveFoodOnly: ['Save the food only', 'احفظ الصنف بس'],
    foodSaved: ['Saved in My foods', 'اتحفظ في أصنافي'],
    foodSavedNotLogged: ['The food is saved in My foods, but it was not added to the meal.', 'الصنف اتحفظ في أصنافي، بس ماتضافش للوجبة.'],
    nothingSaved: ['Nothing was saved. Try again.', 'مفيش حاجة اتحفظت. جرّب تاني.'],
    foodName: ['Food name', 'اسم الصنف'],
    foodNamePlaceholder: ['For example yogurt', 'مثال زبادي'],
    servingSize: ['The amount the label is for', 'الكمية اللي الملصق ليها'],
    energyKcal: ['Calories', 'السعرات'],
    proteinG: ['Protein (g)', 'بروتين (جم)'],
    carbG: ['Carb (g)', 'كارب (جم)'],
    fatG: ['Fat (g)', 'دهون (جم)'],
    fiberG: ['Fibre (g)', 'ألياف (جم)'],
    sugarG: ['Sugars (g)', 'سكريات (جم)'],
    satfatG: ['Saturated fat (g)', 'دهون مشبعة (جم)'],
    sodiumMg: ['Sodium (mg)', 'صوديوم (مجم)'],
    optional: ['optional', 'اختياري'],
    energyOnlyTitle: ['Calories only', 'سعرات فقط'],
    energyOnlyHint: ['Use this when you only know the calories. {app} records it and says the rest is missing.', 'استخدمها لما تعرف السعرات بس. {app} بيسجّلها وبيقول إن الباقي ناقص.'],
    whatIsMissing: ['What will be missing', 'اللي هيكون ناقص'],
    missingMacrosOnly: ['Only calories are recorded: protein, carb and fat are missing.', 'السعرات بس هتتسجل: البروتين والكارب والدهون ناقصة.'],
    missingList: ['Not on the label:', 'مش موجود على الملصق:'],
    nameRequired: ['Give the food a name.', 'اكتب اسم للصنف.'],
    energyRequired: ['Type the calories.', 'اكتب السعرات.'],
    amountRequired: ['Type a quantity greater than zero.', 'اكتب كمية أكبر من صفر.'],
    cancel: ['Cancel', 'إلغاء'],
    close: ['Close', 'إغلاق'],

    /* ---- details ---- */
    detailsTitle: ['Details', 'التفاصيل'],
    macros: ['Macros', 'الماكروز'],
    macroShare: ['of macro energy', 'من طاقة الماكروز'],
    macroShareNote: ['Shares are of the energy the macros add up to at 4/4/9, so they can differ from the label calories.', 'النسب من الطاقة اللي الماكروز بتجمعها بـ4/4/9، فممكن تختلف عن سعرات الملصق.'],
    shareHidden: ['A macro is missing, so the shares are hidden.', 'في ماكرو ناقص، فالنسب متخفية.'],
    other: ['Fibre, sugars and sodium', 'ألياف وسكريات وصوديوم'],
    vitamins: ['Vitamins', 'الفيتامينات'],
    minerals: ['Minerals', 'المعادن'],
    vitaminsAndMinerals: ['Vitamins and minerals', 'الفيتامينات والمعادن'],
    noMicros: ['No micronutrient values on this day.', 'مفيش قيم مغذيات دقيقة في اليوم ده.'],
    microsNote: ['Totals of the values the sources give. A missing value is not a zero.', 'إجمالي القيم اللي المصادر بتديها. القيمة الناقصة مش صفر.'],
    total: ['Total', 'الإجمالي'],

    /* ---- units and words ---- */
    g: ['g', 'جم'],
    mg: ['mg', 'مجم'],
    ug: ['µg', 'ميكروجم'],
    ml: ['ml', 'مل'],
    kcalShort: ['kcal', 'سعرة'],

    /* ---- energy makeup ---- */
    energyFromSource: ['From the sources', 'من المصادر'],
    energyFromMacros: ['Estimated from the macros', 'تقدير من الماكروز'],
    energyUnknown: ['Entries with no energy value', 'إدخالات من غير قيمة سعرات'],
    energyPartlyEstimated: ['Part of the day\'s energy is a 4/4/9 estimate, not a label value.', 'جزء من سعرات اليوم تقدير بـ4/4/9، مش قيمة من الملصق.'],
    energyPartlyUnknown: ['Some entries have no energy value, so the day\'s total is incomplete.', 'في إدخالات من غير سعرات، فإجمالي اليوم ناقص.'],
    noValueRecorded: ['No value recorded', 'مفيش قيمة مسجلة'],

    /* ---- failures ---- */
    storageUnavailable: ['Device storage is not available', 'التخزين على الجهاز مش متاح'],
    storageUnavailableHint: ['Nothing was saved and nothing was lost. The log needs device storage: check that this browser allows it, or open {app} outside private mode.', 'مفيش حاجة اتحفظت ومفيش حاجة ضاعت. السجل محتاج تخزين على الجهاز: اتأكد إن المتصفح بيسمح بيه، أو افتح {app} برة وضع التصفح الخاص.'],
    amountInvalid: ['Type an amount greater than zero.', 'اكتب كمية أكبر من صفر.'],
    loadFailed: ['The log could not be read.', 'مقدرناش نقرا السجل.'],
    loadFailedHint: ['Nothing was changed. Try again.', 'مفيش حاجة اتغيرت. حاول تاني.'],
    writeFailed: ['The save did not go through.', 'الحفظ متمشّ.'],
    writeFailedHint: ['Your entry is not recorded yet. Try again.', 'الإدخال لسه ماتسجلش. حاول تاني.'],
    settingsFailed: ['The setting was not saved.', 'الإعداد ماتحفظش.'],
    targetInvalid: ['Type the target as a number of calories, for example 2000.', 'اكتب الهدف رقم سعرات، مثال 2000.'],
};

/* Every key in this file, so a test can read every string a nutrition screen
 * can show instead of the four someone remembered. */
export const NUTRITION_KEYS = Object.keys(T);

/* `{app}` is the app's own name, read from the app dictionary in the same
 * language rather than written into the sentence: four nutrition hints spelled
 * the old name out by hand, so all four drifted from the rest of the app. */
export function nt(lang: Lang, key: string): string {
    const row = T[key];
    if (!row) return key;
    const appName = APP_DICT.appName[lang === 'ar' ? 1 : 0];
    return (lang === 'ar' ? row[1] : row[0]).split('{app}').join(appName);
}

/** Fills {a} and {b} placeholders. */
export function ntFill(lang: Lang, key: string, values: Record<string, string | number>): string {
    let out = nt(lang, key);
    for (const [k, v] of Object.entries(values)) out = out.split(`{${k}}`).join(String(v));
    return out;
}

export type NutritionCountKind = 'item' | 'food' | 'meal';

const AR_COUNT: Record<NutritionCountKind, { one: string; two: string; few: string; many: string }> = {
    item: { one: 'صنف', two: 'صنفان', few: 'أصناف', many: 'صنف' },
    food: { one: 'أكلة', two: 'أكلتان', few: 'أطعمة', many: 'أكلة' },
    meal: { one: 'وجبة', two: 'وجبتان', few: 'وجبات', many: 'وجبة' },
};

const EN_COUNT: Record<NutritionCountKind, [string, string]> = {
    item: ['item', 'items'],
    food: ['food', 'foods'],
    meal: ['meal', 'meals'],
};

/** The counted noun that stands next to a number shown separately. */
export function countWord(lang: Lang, n: number, kind: NutritionCountKind): string {
    if (lang === 'en') return n === 1 ? EN_COUNT[kind][0] : EN_COUNT[kind][1];
    const f = AR_COUNT[kind];
    if (n === 1) return f.one;
    if (n === 2) return f.two;
    if (n >= 3 && n <= 10) return f.few;
    return f.many;
}

/** Number and noun as one phrase, for places where they cannot be split. */
export function countPhrase(lang: Lang, n: number, kind: NutritionCountKind): string {
    if (lang === 'en') return `${n} ${countWord(lang, n, kind)}`;
    const f = AR_COUNT[kind];
    if (n === 0) return `لا ${f.few}`;
    if (n === 1) return `${f.one} واحد`;
    if (n === 2) return f.two;
    return `${n} ${countWord(lang, n, kind)}`;
}

/** The plan's own sentence: «القيمة ناقصة في 2 من 5 أطعمة». */
export function missingInFoodsText(lang: Lang, missing: number, total: number): string {
    if (lang === 'en') {
        return missing === 1
            ? `The value is missing in 1 of ${total} foods`
            : `The value is missing in ${missing} of ${total} foods`;
    }
    return `القيمة ناقصة في ${missing} من ${total} أطعمة`;
}
