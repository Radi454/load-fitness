import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileRouter } from '@instinct/files';
import { App } from './App';
import { APP_NAME } from './i18n';
import { registerOffline } from './lib/sw/client';
import './style.css';

/* The hosted File preview runs inside the viewer's frame: show the app in a phone-sized
   viewport there. The published site renders the app full screen. */
const embedded = (() => {
    try {
        if (/[?&]frame=1/.test(window.location.search)) return true;
        return window.self !== window.top;
    } catch {
        return true;
    }
})();

const Preview = (
    <div className="ld-prev" dir="rtl" lang="ar">
        <div className="ld-prev-head">
            <div className="ld-prev-h">{APP_NAME} — الشكل القديم</div>
            <p className="ld-prev-p">
                نفس التطبيق ونفس المحرّك، بالشكل القديم على كل شاشة. جرّب التابات السبعة، ابدأ حصة،
                وسجّل مجموعة. اللغة والثيم والوحدات من تاب الإعدادات.
            </p>
        </div>
        <div className="ld-phone"><App /></div>
        <p className="ld-prev-f">
            بيانات المعاينة محفوظة على المتصفح ده بس. النسخة المنشورة على GitHub Pages لسه زي ما هي.
        </p>
    </div>
);

createRoot(document.getElementById('root')!).render(<FileRouter>{embedded ? Preview : <App />}</FileRouter>);

/* Keep the app and the nutrition catalog on the device, so the next opening
   works with the network off. The preview inside the hosted File frame is not a
   site of ours: it runs without a worker. */
if (!embedded) registerOffline();
