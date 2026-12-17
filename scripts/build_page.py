#!/usr/bin/env python3
"""build_page.py — one command per page: split, face-normalise, compose, gate, re-measure.

usage: python3 scripts/build_page.py three-panel.png out-prefix [FACETARGET=64] [KEYMETHOD=grip]

Why this exists (main 14:59): the FACE WIDTH is the size gate, so the scale must be driven by the
face box, not by the crown. panel_split's TARGET= path scales on the crown; this driver measures
the three cells with headheight2.analyse() (the same detector the audit used), takes the page
median face width, and scales all three cells by the same factor to hit FACETARGET (p6 = 64 px).
One scale per page, never per panel. Refuses a factor over 15% and reports instead of applying.
"""
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

import headheight2
import normcell

GROUND = 405
TARGET = 64.0
LIMIT = 0.15


def faces(paths):
    out = []
    for p in paths:
        c = headheight2.analyse(Image.open(p).convert('RGB'))
        if not c:
            out.append(None)
            continue
        y0, x0, _, x1, y1, w, h, eyes, top = c[0]
        out.append(dict(face=w, crown=top, head=y1 - y0))
    return out


def main():
    args = [a for a in sys.argv[1:] if '=' not in a]
    kw = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
    src, prefix = args[0], args[1]
    target = float(kw.get('FACETARGET', TARGET))
    km = kw.get('KEYMETHOD')
    env = dict(os.environ)
    if km:
        env['KEYMETHOD'] = km

    split = [sys.executable, 'scripts/panel_split.py', src, prefix]
    if km:
        split.append('KEYMETHOD=' + km)
    print('--- panel_split')
    r = subprocess.run(split, capture_output=True, text=True, env=env)
    print(r.stdout.rstrip())
    if r.returncode not in (0, 3):
        print(r.stderr.rstrip())
        raise SystemExit(r.returncode)

    cells = ['/tmp/_ps_cell%d.png' % i for i in (1, 2, 3)]
    f0 = faces(cells)
    print('--- faces before  END %s  KEY %s  START %s' % tuple(f0))
    got = [f['face'] for f in f0 if f]
    if len(got) < 3:
        raise SystemExit('face not found in every panel - NOT MEASURED, report and do not scale')
    med = sorted(got)[1]
    s = target / med
    print('median face %d, target %.0f, scale %.4f' % (med, target, s))

    if abs(s - 1.0) <= 0.02:
        print('within 2% of target: cells kept as drawn')
        scaled = cells
    else:
        if abs(s - 1.0) > LIMIT and 'ALLOW' not in kw:
            print('REFUSED: x%.3f is over the 15%% limit - reporting, not applying' % s)
            scaled = cells
        else:
            scaled = [normcell.norm_cell(c, s, GROUND, out='/tmp/_ps_face%d.png' % (i + 1))
                      for i, c in enumerate(cells)]
            print('scaled cells written')

    print('--- compose')
    r = subprocess.run([sys.executable, 'scripts/compose3ar.py', scaled[2], scaled[1], scaled[0],
                        prefix + '-grid.png'], capture_output=True, text=True)
    print(r.stdout.rstrip(), r.stderr.rstrip())
    if r.returncode:
        raise SystemExit(r.returncode)

    print('--- pagegate')
    r = subprocess.run([sys.executable, 'scripts/pagegate.py', prefix + '-grid.png'],
                       capture_output=True, text=True, env=env)
    print(r.stdout.rstrip())
    if r.returncode not in (0, 3):
        print(r.stderr.rstrip())
        raise SystemExit(r.returncode)

    grid = prefix + '-grid.png'
    im = Image.open(grid).convert('RGB')
    W, H = im.size
    cw = W // 3
    gc = []
    for i in range(3):
        im.crop((i * cw, 0, (i + 1) * cw, H)).save('/tmp/_gp%d.png' % (i + 1))
        gc.append('/tmp/_gp%d.png' % (i + 1))
    print('--- faces on the final grid  END %s  KEY %s  START %s' % tuple(faces(gc)))
    print('grid %s %dx%d' % (grid, W, H))


main()
