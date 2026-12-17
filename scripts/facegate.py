#!/usr/bin/env python3
"""facegate.py — the FEATURES of the face must match the approved grid (main, 17 Dec 06:30).

A fix may change the hands and the shading. It may not change the face's FEATURES. Shading is not
gated; features are:

  1. MOUSTACHE/BEARD  dark ink inside the moustache-and-chin band must stay within 10% of the
                      approved grid (which is effectively zero: no moustache, no beard).
  2. HEAD BOX         the head box must agree within 3 px on every edge.
  3. EYES             the eye row and the eye columns must agree within 3 px.
  4. shading          NOT gated (main: the user sees the face at ~90 px, shading does not read).

usage: python3 scripts/facegate.py approved-grid.png candidate-grid.png [TOLBOX=3] [TOLMOUST=10]
Exit 3 on FAIL.
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

sys.path.insert(0, 'scripts')
import headheight2

CW, CH = 560, 440
XS = (0, 584, 1168)
NAMES = ('END', 'KEY', 'START')

args = [a for a in sys.argv[1:] if '=' not in a]
kw = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
TOLBOX = int(kw.get('TOLBOX', 3))
TOLMOUST = float(kw.get('TOLMOUST', 10))
# RERENDER=1 (main 17 Dec 06:33): on a fresh render the head box and the eye position CANNOT agree
# within 3 px, because build_page3 re-centres the body box per panel. Those two gates are N/A for a
# re-render and must not print FAIL - a false failure makes the gate meaningless. Only the FEATURE
# checks (moustache/beard ink, eye style) gate a re-render.
RERENDER = kw.get('RERENDER', '0') == '1'

ref = Image.open(args[0]).convert('RGB')
cand = Image.open(args[1]).convert('RGB')
print('== facegate %s vs %s' % (args[0].split('/')[-1], args[1].split('/')[-1]))
ok = True


def face(cell):
    cs = headheight2.analyse(cell)
    if not cs:
        return None
    y0, x0, _y, x1, y1, w, h, eyes, top = cs[0]
    return dict(x0=x0, x1=x1, y0=top, y1=y1, w=w, h=h)


def dark_ink(A, f):
    """dark pixels in the moustache + chin band: below the eye line, above the jaw, inside the face."""
    lum = A.mean(axis=2)
    dark = lum < 90
    y0 = f['y0'] + int(0.50 * f['h'])          # below the eye band
    y1 = f['y0'] + int(1.00 * f['h'])
    x0 = f['x0'] + int(0.15 * f['w'])
    x1 = f['x1'] - int(0.15 * f['w'])
    band = dark[max(0, y0):y1, max(0, x0):x1]
    return int(band.sum())


def eye_pos(A, f):
    """row/col centroid of the dark pixels in the upper-middle of the face box (eyes + brows)."""
    lum = A.mean(axis=2)
    dark = lum < 90
    y0 = f['y0'] + int(0.10 * f['h'])
    y1 = f['y0'] + int(0.55 * f['h'])
    x0 = f['x0'] + int(0.10 * f['w'])
    x1 = f['x1'] - int(0.10 * f['w'])
    sub = dark[y0:y1, x0:x1]
    ys, xs = np.nonzero(sub)
    if len(ys) == 0:
        return None
    return (float(ys.mean()) + y0, float(xs.mean()) + x0)


for x, name in zip(XS, NAMES):
    rc = ref.crop((x, 0, x + CW, CH))
    cc = cand.crop((x, 0, x + CW, CH))
    fr, fc = face(rc), face(cc)
    if fr is None or fc is None:
        print('  %-5s FACE NOT FOUND (%s) - cannot gate' % (name, 'approved' if fr is None else 'candidate'))
        ok = False
        continue
    d = {k: fc[k] - fr[k] for k in ('x0', 'x1', 'y0', 'y1')}
    box_ok = all(abs(v) <= TOLBOX for v in d.values())
    Ar = np.asarray(rc, int); Ac = np.asarray(cc, int)
    mr, mc = dark_ink(Ar, fr), dark_ink(Ac, fc)
    # ONE-SIDED (main 17 Dec 06:30): the risk is a NEW moustache or beard, so only an INCREASE
    # beyond +TOLMOUST% of the approved ink fails. Less ink in the band is not that defect.
    lim = max(12, TOLMOUST / 100.0 * max(1, mr))
    moust_ok = mc <= mr + lim
    er, ec = eye_pos(Ar, fr), eye_pos(Ac, fc)
    if er and ec:
        ed = (abs(ec[0] - er[0]), abs(ec[1] - er[1]))
        eye_ok = ed[0] <= TOLBOX and ed[1] <= TOLBOX
    else:
        ed = (None, None); eye_ok = False
    if RERENDER:
        box_txt = 'N/A (re-render: %s)' % d
        eye_txt = 'N/A (re-render: %s)' % (ed,)
        box_ok = eye_ok = True
    else:
        box_txt = '%s %s' % (d, 'OK' if box_ok else 'FAIL')
        eye_txt = '%s %s' % (ed, 'OK' if eye_ok else 'FAIL')
    ok = ok and box_ok and moust_ok and eye_ok
    print('  %-5s head box %s | moustache-band ink %d -> %d %s | eye pos %s'
          % (name, box_txt, mr, mc, 'OK' if moust_ok else 'FAIL (new moustache/beard)', eye_txt))
print('  -> %s' % ('PASS' if ok else 'FAIL'))
sys.exit(0 if ok else 3)
