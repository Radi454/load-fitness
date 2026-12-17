#!/usr/bin/env python3
"""headcheck.py - does build_page3 have a FACE to scale each panel by?

build_page3 normalises every panel by its face height. When headheight2 cannot find the face it can
lock onto a hand, a dumbbell or a shoe instead, and the panel is then scaled by the wrong thing - the
page still composes and still passes pagegate. That is a silent defect (seated-calf-raise r4 END/START,
reverse-curl r4 END all anchored on a hand or a dumbbell).

usage: python3 scripts/headcheck.py grid.png [grid.png ...]     exit 3 if any panel has no face, or the
head width spread across the three panels is over 8%.
"""
import sys
sys.path.insert(0, 'scripts')
import headheight2
from PIL import Image

CW, CH = 560, 440
XS = (0, 584, 1168)
NAMES = ('END', 'KEY', 'START')
bad = 0
for p in sys.argv[1:]:
    im = Image.open(p).convert('RGB')
    found = []
    for x in XS:
        c = headheight2.analyse(im.crop((x, 0, x + CW, CH)))
        found.append((c[0][5], c[0][6]) if c else None)
    print('== %s' % p.split('/')[-1])
    for n, f in zip(NAMES, found):
        print('   %-5s %s' % (n, 'face %dx%d' % f if f else 'NO FACE FOUND - scale anchor is not the head'))
    import numpy as np
    a = np.asarray(im).astype(int)
    hs = []
    for x in XS:
        c = a[:, x:x + CW]; bg = c[2, 2]
        m = (np.abs(c - bg).sum(2) > 18)
        ys = np.where(m.any(1))[0]
        hs.append(int(ys.max() - ys.min() + 1) if len(ys) else 0)
    ratio = hs[1] / ((hs[0] + hs[2]) / 2.0)
    print('   ink height %s  middle/outer %.1f%% -> %s' % (hs, ratio * 100, 'OK' if 0.92 <= ratio <= 1.08 else 'FAIL'))
    if not (0.92 <= ratio <= 1.08):
        bad += 1
    if None in found:
        bad += 1
        print('   -> FAIL (a panel has no face to scale by)')
        continue
    ws = [f[0] for f in found]
    spread = (max(ws) - min(ws)) / float(sum(ws) / 3.0)
    print('   head width %s spread %.1f%% -> %s' % (ws, spread * 100, 'OK' if spread <= 0.08 else 'FAIL'))
    if spread > 0.08:
        bad += 1
sys.exit(3 if bad else 0)
