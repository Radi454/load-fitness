import React from 'react';
import type { GroupId } from '../lib/types';

/* The anatomy plates the muscle picker lights up.
 *
 * Two files, loaded as their own assets (never inlined): a front and a back
 * render of the same figure. Each card crops to its own region with a viewBox,
 * and the muscles a card stands for are painted as soft blue shapes over the
 * plate. Keeping it to two images is the whole point: six cards, two files,
 * ~29 KB total, and one figure across the screen so the cards read as one body.
 *
 * `box` is [x, y, width, height] in the 512x768 plate's own coordinates. The
 * aspect of every box is 150:168, the aspect of the card's plate, so nothing is
 * cropped twice.
 */

export type PlateId = 'front' | 'back';

export type MuscleCard = {
    id: string;
    /** i18n key for the card's label. */
    key: string;
    plate: PlateId;
    /** Muscle ids painted on the plate, from the tables below. */
    lit: string[];
    /** The library groups the card selects. */
    groups: GroupId[];
    box: [number, number, number, number];
};

type Blob = [number, number, number, number];

const FRONT: Record<string, Blob[]> = {
    pecs: [[232, 174, 30, 26], [280, 174, 30, 26]],
    abs: [[256, 244, 24, 42]],
    obliques: [[216, 262, 12, 28], [296, 262, 12, 28]],
    frontdelts: [[172, 158, 25, 25], [340, 158, 25, 25]],
    sidedelts: [[160, 168, 20, 22], [352, 168, 20, 22]],
    biceps: [[176, 232, 21, 36], [336, 232, 21, 36]],
    forearms: [[142, 322, 18, 58], [370, 322, 18, 58]],
    quads: [[218, 400, 30, 42], [294, 400, 30, 42], [212, 470, 24, 40], [300, 470, 24, 40]],
    calves: [[216, 572, 19, 52], [296, 572, 19, 52]],
};

const BACK: Record<string, Blob[]> = {
    traps: [[256, 130, 42, 24], [232, 104, 18, 12], [280, 104, 18, 12]],
    lats: [[206, 258, 26, 44], [306, 258, 26, 44]],
    midback: [],
    erectors: [[246, 306, 11, 20], [266, 306, 11, 20]],
    reardelts: [[180, 175, 24, 24], [332, 175, 24, 24]],
    triceps: [[175, 250, 22, 40], [337, 250, 22, 40]],
    backforearms: [[152, 340, 18, 58], [360, 340, 18, 58]],
    glutes: [[230, 370, 30, 34], [282, 370, 30, 34]],
    hams: [[222, 465, 26, 48], [290, 465, 26, 48]],
    backcalves: [[216, 570, 19, 54], [296, 570, 19, 54]],
};

const PLATES: Record<PlateId, { file: string; muscles: Record<string, Blob[]> }> = {
    front: { file: 'assets/media/anatomy/front.webp', muscles: FRONT },
    back: { file: 'assets/media/anatomy/back.webp', muscles: BACK },
};

/* The six cards, in the order the reference shows them. `groups` is what the
   card actually selects in the library, so a card is a shortcut for its groups
   and every existing group stays reachable through Refine. */
export const MUSCLE_CARDS: MuscleCard[] = [
    { id: 'chest', key: 'cardChest', plate: 'front', lit: ['pecs'], groups: ['chest'], box: [106, 26, 301, 337] },
    { id: 'back', key: 'cardBack', plate: 'back', lit: ['traps', 'lats', 'midback', 'erectors'], groups: ['back'], box: [106, 36, 301, 337] },
    { id: 'shoulders', key: 'cardShoulders', plate: 'front', lit: ['frontdelts', 'sidedelts'], groups: ['shoulders'], box: [121, 6, 269, 302] },
    { id: 'arms', key: 'cardArms', plate: 'front', lit: ['biceps', 'forearms'], groups: ['biceps', 'triceps', 'forearms'], box: [85, 100, 341, 382] },
    { id: 'legs', key: 'cardLegs', plate: 'front', lit: ['quads', 'calves'], groups: ['quads', 'hams', 'glutes', 'calves'], box: [105, 300, 301, 337] },
    { id: 'core', key: 'cardCore', plate: 'front', lit: ['abs', 'obliques'], groups: ['core'], box: [128, 116, 256, 287] },
];

export type CardState = 'off' | 'part' | 'on';

export function cardState(card: MuscleCard, groups: GroupId[]): CardState {
    const on = card.groups.filter((g) => groups.includes(g)).length;
    if (on === 0) return 'off';
    return on === card.groups.length ? 'on' : 'part';
}

/** The plate as one SVG: the image and the lit muscles share a coordinate space,
    so a crop is a viewBox and nothing can drift out of register. */
export function AnatomyCard({ card, label, state, onToggle }: {
    card: MuscleCard; label: string; state: CardState; onToggle: () => void;
}) {
    const plate = PLATES[card.plate];
    const [x, y, w, h] = card.box;
    const blobs = card.lit.flatMap((m) => plate.muscles[m] || []);
    const gid = `gxlit-${card.id}`;
    const fid = `gxblur-${card.id}`;
    return <button type="button" className={`gx-mc is-${state}`} aria-pressed={state !== 'off'} onClick={onToggle}>
        <span className="gx-plate">
            <svg viewBox={`${x} ${y} ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
                <defs>
                    <linearGradient id={gid} x1="0" y1="0" x2="0.4" y2="1">
                        <stop offset="0" stopColor="#8FD2FF" />
                        <stop offset="0.45" stopColor="#3D9CFF" />
                        <stop offset="1" stopColor="#087BFF" />
                    </linearGradient>
                    <filter id={fid} x="-30%" y="-30%" width="160%" height="160%">
                        <feGaussianBlur stdDeviation="9" />
                    </filter>
                </defs>
                <image href={plate.file} x="0" y="0" width="512" height="768" preserveAspectRatio="none" />
                {state === 'off' ? null : <g filter={`url(#${fid})`} fill={`url(#${gid})`} opacity="0.95" style={{ mixBlendMode: 'multiply' }}>
                    {blobs.map((b, i) => <ellipse key={i} cx={b[0]} cy={b[1]} rx={b[2]} ry={b[3]} />)}
                </g>}
            </svg>
            {state === 'on' ? <span className="gx-check" aria-hidden="true">✓</span> : null}
            {state === 'part' ? <span className="gx-check is-part" aria-hidden="true">−</span> : null}
        </span>
        <span className="gx-mc-l">{label}</span>
    </button>;
}
