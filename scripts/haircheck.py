#!/usr/bin/env python3
"""Mechanical SIZE gate: hair width per panel.

Why hair width and not ink height (17 Dec 06:46):
ink height measures the silhouette, so it shortens whenever the MIDDLE pose is shorter - a squat, a
lunge, a deadlift, a bent-over row. On the 22 approved pages ink height false-positives at -9.7% to
-20.9% on pages that are correct. Hair width measures the HEAD, which does not change with the pose,
so it isolates a figure drawn at the wrong scale. reverse-plate-curl v1 is the one real defect and it
reads -18.3% on hair against -18.4% on ink; every approved page sits inside +/-8%.

Measured from the top 30 rows of each panel's ink: the widest dark horizontal run = the hair mass.
That reproduces the three values main verified by eye (dumbbell-lunge 56/56/57, glute-bridge 46/49/45,
walking-lunge 52/51/51) exactly.

A deviation only FAILS when the two measures AGREE in sign: a figure drawn at the wrong scale moves
hair width AND ink height by the same factor, while a pose or head-rotation change moves them
differently. deadlift-v1 is the case that proves it - hair -12.2% but ink +10.3%, because the head
turns down in the middle panel; the figure cannot be smaller and taller at once, so that is a rotation
and it passes with a note. reverse-plate-curl reads hair -18.3% and ink -18.4% and fails.

A page it cannot measure FAILS with the reason (main 17 Dec 06:50: a silent skip is not a gate). It never passes
silently. The one case left is the head not being at the top of the ink, where something else (a bench, a bar) is
above it:
  - a panel whose hair width is under 40 px while the others are over 45: the head is not at the top
    of the ink, so something else (a bench, a bar) is above it and the measure does not apply.


Usage: python3 scripts/haircheck.py out/grids/<page>-grid.png [...]   exit 1 on any FAIL
"""
import sys
import numpy as np
from PIL import Image

XS = (0, 584, 1168)
PW = 560
TOL = 8.0


def panel_stats(A):
    h, w = A.shape[:2]
    fl = np.median(np.array([A[2, 2], A[2, w - 3], A[h - 3, 2], A[h - 3, w - 3]]), axis=0)
    ink = np.abs(A - fl).max(axis=2) > 14
    ys = np.where(ink.any(1))[0]
    if len(ys) == 0:
        return 0, 0
    y0, y1 = ys.min(), ys.max()
    dark = A.mean(axis=2) < 80
    hw = 0
    for y in range(y0, min(y0 + 30, h)):
        r = dark[y]
        i = 0
        while i < w:
            if r[i]:
                j = i
                while j < w and r[j]:
                    j += 1
                hw = max(hw, j - i)
                i = j
            else:
                i += 1
    return hw, int(y1 - y0 + 1)


def check(path, tol=TOL):
    im = Image.open(path).convert('RGB')
    res = []
    for i in range(3):
        A = np.asarray(im.crop((XS[i], 0, XS[i] + PW, 440))).astype(int)
        res.append(panel_stats(A))
    hair = [r[0] for r in res]
    ink = [r[1] for r in res]
    # NO "lying figure" skip: ink height does not identify a lying body (glute-bridge 239, lying-leg-curl
    # 400) and a bent-over middle panel legitimately shortens the ink (romanian-deadlift 292). The skip
    # that matters is the head not being at the top of the ink, below.
    if max(hair) < 25:
        return 'FAIL', ('NOT MEASURED: the top of the ink is only %s px wide in every panel, so it is not the head - a '
                        'cable, a rope or a bar hangs above it (rope-pushdown). Record the size as verified by eye, '
                        'named, or do not pass it' % hair), hair, ink
    if min(hair) < 40 and max(hair) > 45:
        return 'FAIL', 'NOT MEASURED: the head is not at the top of the ink in one panel (hair %s) - a bench or a bar sits above it, so hair width is not a size measure on this page. Record the size as verified by eye, named, or do not pass it' % hair, hair, ink
    mid = (hair[0] + hair[2]) / 2.0
    if mid == 0:
        return 'FAIL', 'no hair measured', hair, ink
    dev = 100.0 * (hair[1] - mid) / mid
    mink = (ink[0] + ink[2]) / 2.0
    idev = 100.0 * (ink[1] - mink) / mink
    note = 'hair %s  KEY vs outer %+.1f%%  (ink %+.1f%%)' % (hair, dev, idev)
    if abs(dev) <= tol:
        return 'PASS', note, hair, ink
    if dev * idev < 0:
        return 'PASS', note + '  -> hair and ink disagree in sign: head rotation, not scale', hair, ink
    if abs(idev) <= tol:
        return 'PASS', note + '  -> ink agrees it is not a scale change', hair, ink
    return 'FAIL', note + '  -> both measures agree: figure drawn at the wrong scale', hair, ink


def main():
    bad = 0
    for p in sys.argv[1:]:
        v, note, hair, ink = check(p)
        if v == 'FAIL':
            bad += 1
        print('%-5s %-46s %-70s ink %s' % (v, p.split('/')[-1], note, ink))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
