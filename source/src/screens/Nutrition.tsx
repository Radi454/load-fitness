import React from 'react';
import type { Lang } from '../lib/types';
import { nutritionPorts } from '../lib/nutrition-ports';
import { NutritionPage } from '../features/nutrition/ui';

/* The nutrition page: a separate screen over the four tabs, opened from the
   Today card, so the tabs stay as they are.

   The shell owns the frame and the way back; the page itself is path C's, and it
   reads and writes only through the ports in lib/nutrition-ports.ts. */
export function NutritionScreen({ lang, go, initialDate, openAdd }: { lang: Lang; go: (tab: string) => void; initialDate?: string; openAdd?: boolean }) {
    return <NutritionPage lang={lang} ports={nutritionPorts()} initialDate={initialDate} openAddOnMount={openAdd} onBack={() => go('today')} />;
}
