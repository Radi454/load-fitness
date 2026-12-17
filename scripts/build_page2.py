#!/usr/bin/env python3
"""build_page2.py - per-panel face normalisation (main 16 Dec 12:48).

Split the ONE render, measure the face box in each panel, then scale EACH panel by its own factor so
the face height is equal across the three panels, and compose the grid. This is still a single render,
so rule 11 (no cell splicing between renders) holds: nothing is imported from another render, only the
panel's own pixels are rescaled.

usage: python3 scripts/build_page2.py three-panel.png out-prefix [FACETARGET=64] [KEYMETHOD=grip]
"""
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image

import headheight2
import normcell

GROUND = 405
TARGET = 64.0


def face(p):
    c = headheight2.analyse(Image.open(p).convert('RGB'))
    if not c:
        return None
    y0, x0, _, x1, y1, w, h, eyes, top = c[0]
    return dict(face=w, crown=top, head=y1 - y0)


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
    f = [face(p) for p in cells]
    print('--- faces before  END %s  KEY %s  START %s' % tuple(f))
    if any(x is None for x in f):
        raise SystemExit('face not found in every panel - NOT MEASURED, do not scale')
    med = min(x['face'] for x in f)  # common target = the SMALLEST face, so every panel is scaled DOWN
                                      # or kept: scaling up overflows the cell box (BLEED/BOTTOM/TOP fail)
    print('median face %d' % med)

    scaled = []
    for i, (p, x) in enumerate(zip(cells, f)):
        s = med / float(x['face'])
        if abs(s - 1.0) <= 0.01:
            scaled.append(p)
            print('cell%d face %d kept as drawn' % (i + 1, x['face']))
            continue
        q = '/tmp/_ps2_face%d.png' % (i + 1)
        normcell.norm_cell(p, s, GROUND, out=q)
        scaled.append(q)
        print('cell%d face %d -> x%.4f' % (i + 1, x['face'], s))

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

    grid = prefix + '-grid.png'
    im = Image.open(grid).convert('RGB')
    W, H = im.size
    cw = W // 3
    gc = []
    for i in range(3):
        im.crop((i * cw, 0, (i + 1) * cw, H)).save('/tmp/_gp2_%d.png' % (i + 1))
        gc.append('/tmp/_gp2_%d.png' % (i + 1))
    print('--- faces on the final grid  END %s  KEY %s  START %s' % tuple(face(p) for p in gc))
    print('grid %s %dx%d' % (grid, W, H))


main()
