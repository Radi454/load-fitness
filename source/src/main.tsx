import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileRouter } from '@instinct/files';
import { App } from './App';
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
            <div className="ld-prev-h">LOAD — معاينة النسخة الجديدة</div>
            <p className="ld-prev-p">
                ده التطبيق شغّال جوه إطار بحجم موبايل. جرّب التنقل بين التابات، ابدأ حصة، وسجّل مجموعة.
                غيّر اللغة من الإعدادات (علامة الترس فوق).
            </p>
        </div>
        <div className="ld-phone"><App /></div>
        <p className="ld-prev-f">
            بيانات المعاينة محفوظة على المتصفح ده بس. النسخة المنشورة على GitHub Pages لسه زي ما هي.
        </p>
    </div>
);

createRoot(document.getElementById('root')!).render(<FileRouter>{embedded ? Preview : <App />}</FileRouter>);
