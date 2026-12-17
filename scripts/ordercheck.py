#!/usr/bin/env python3
"""ordercheck.py - mechanical slot-order check for a 3-panel grid (main 17 Dec 06:20).

The grid contract is END | KEY POINT | START, and for this library every line is written
"S ... M ... E=S", so the two OUTER panels must hold the same pose and the MIDDLE panel must hold
the far end of the movement. That is checkable without knowing the exercise:

  sim_outer     IoU(panel 1, panel 3)   - the two ends must agree
  sim_mid_end   IoU(panel 2, panel 1)   - if this is high the middle DUPLICATES the end
  sim_mid_start IoU(panel 2, panel 3)   - same on the other side

PASS when the outer pair agrees at least as well as either middle-vs-end pair by a margin, and the
outer pair agrees at all. FAIL names the slot that looks wrong. Exit 2 on FAIL so it can gate a build.

usage: python3 scripts/ordercheck.py grid.png [MARGIN=0.05] [FLOOR=0.75] [ASYMMETRIC=1]
  ASYMMETRIC=1 skips the outer-pair requirement and only demands that the middle differs from both ends.
"""
import sys
import numpy as np
from PIL import Image

PW, GAP, BG = 560, 24, 236


def panels(path):
    im = np.asarray(Image.open(path).convert('RGB')).astype(np.int16)
    if im.shape[1] < 3 * PW:
        raise SystemExit('unexpected width %s' % (im.shape,))
    return [im[:, i * (PW + GAP):i * (PW + GAP) + PW] for i in range(3)]


def mask(p):
    return np.abs(p - BG).max(axis=2) > 8


def shift(m, dy, dx):
    out = np.zeros_like(m)
    H, W = m.shape
    ys0, ys1 = max(0, dy), min(H, H + dy)
    xs0, xs1 = max(0, dx), min(W, W + dx)
    out[ys0:ys1, xs0:xs1] = m[ys0 - dy:ys1 - dy, xs0 - dx:xs1 - dx]
    return out


def centred(m):
    ys, xs = np.nonzero(m)
    if not len(ys):
        return m
    cy, cx = int(round(ys.mean())), int(round(xs.mean()))
    return shift(m, m.shape[0] // 2 - cy, m.shape[1] // 2 - cx)


def iou(a, b):
    return float((a & b).sum()) / max((a | b).sum(), 1)


def main():
    args = [a for a in sys.argv[1:] if '=' not in a]
    kw = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
    path = args[0]
    margin = float(kw.get('MARGIN', 0.05))
    floor = float(kw.get('FLOOR', 0.75))
    asym = 'ASYMMETRIC' in kw

    ps = panels(path)
    m = [centred(mask(p)) for p in ps]
    so = iou(m[0], m[2])          # END vs START
    me = iou(m[1], m[0])          # KEY vs END
    ms = iou(m[1], m[2])          # KEY vs START
    print('== ordercheck %s' % path)
    print('   sim_outer(END,START)=%.3f  sim_mid_end(KEY,END)=%.3f  sim_mid_start(KEY,START)=%.3f'
          % (so, me, ms))
    # second, sharper criterion: the silhouette CENTROID height per panel. On a page whose far end is a
    # hinge, a squat or a lift, the middle panel's mass sits at a different height from the ends; a
    # middle panel that repeats an end's centroid is the same pose. (Lowest ink is useless: every cell is
    # aligned on the ground line, so the feet always sit at the same row.)
    cen = []
    for i in range(3):
        ys = np.nonzero(mask(ps[i]))[0]
        cen.append(float(ys.mean()) if len(ys) else 0.0)
    H = ps[0].shape[0]
    d_ends = abs(cen[0] - cen[2]) / float(H)
    d_mid = min(abs(cen[1] - cen[0]), abs(cen[1] - cen[2])) / float(H)
    print('   centroid row  END %.1f  KEY %.1f  START %.1f   ends differ %.1f%%   middle vs nearest end %.1f%%'
          % (cen[0], cen[1], cen[2], 100 * d_ends, 100 * d_mid))
    # The centroid is reported, NOT gated: on a leg extension the shin travels far while the mass barely
    # moves, so a fixed centroid threshold false-fails correct pages. The IoU criterion above is the gate.
    if d_mid < 0.03:
        print('   note: the middle panel sits close to an end in mass (%.1f%%) - check it by eye' % (100 * d_mid))
    worst_mid = max(me, ms)
    if not asym and so < floor:
        print('   FAIL: the two END panels do not hold the same pose (sim_outer %.3f < %.2f)' % (so, floor))
        raise SystemExit(2)
    if worst_mid + margin > so:
        which = 'END' if me >= ms else 'START'
        print('   FAIL: the MIDDLE panel duplicates the %s panel (sim %.3f vs outer %.3f) - the far end is '
              'not in the middle slot' % (which, worst_mid, so))
        raise SystemExit(2)
    print('   PASS: outer pair agrees (%.3f) and the middle differs from both ends (%.3f / %.3f)' % (so, me, ms))


main()
