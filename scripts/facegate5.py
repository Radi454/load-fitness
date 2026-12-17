#!/usr/bin/env python3
"""Attempt 5 at a mechanical face gate (main's idea, 17 Dec 06:44):
a SEPARATE DARK BLOB in the band between the nose base and the mouth line.

Why attempts 1-4 failed: they measured the whole panel (mouth-band darkness, NCC on the head
box, eye-aligned NCC template, panel-wide blob share). The moustache is a small feature and the
panel-wide statistics are dominated by the pose, the machine and the shorts. This one frames the
FACE itself, then measures only the nose-to-mouth band.

Also reports ink height per panel (main's size question on rows 23-24).
"""
import sys, os
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

XS = (0, 584, 1168)
PW = 560


def panel(im, i):
    return im.crop((XS[i], 0, XS[i] + PW, 440))


def floor_of(A):
    h, w = A.shape[:2]
    corners = np.array([A[2, 2], A[2, w - 3], A[h - 3, 2], A[h - 3, w - 3]])
    return np.median(corners, axis=0)


def ink_bbox(A, floor):
    m = np.abs(A - floor).max(axis=2) > 14
    ys, xs = np.where(m)
    if len(ys) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def skin_box(A):
    """largest skin blob = the face/neck; returns (x0,y0,x1,y1) or None"""
    R, G, B = A[:, :, 0], A[:, :, 1], A[:, :, 2]
    skin = (R > 150) & (R > G + 25) & (G > B + 10) & (G < 0.85 * R)
    lab, n = ndi.label(ndi.binary_closing(skin, np.ones((3, 3))))
    best, box = 0, None
    for k, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        area = int((lab[sl] == k + 1).sum())
        if area > best:
            best, box = area, (sl[1].start, sl[0].start, sl[1].stop, sl[0].stop)
    return box


def band_stats(A, box):
    x0, y0, x1, y1 = box
    h, w = y1 - y0, x1 - x0
    by0, by1 = int(y0 + 0.52 * h), int(y0 + 0.88 * h)
    bx0, bx1 = int(x0 + 0.18 * w), int(x0 + 0.82 * w)
    sub = A[by0:by1, bx0:bx1]
    lum = sub.mean(axis=2)
    dark = lum < 90
    if dark.sum() == 0:
        return dict(frac=0.0, maxrun=0, blob=(0, 0, 0), nblob=0)
    # longest vertical run per column
    maxrun = 0
    for c in range(dark.shape[1]):
        run = 0
        for r in range(dark.shape[0]):
            run = run + 1 if dark[r, c] else 0
            maxrun = max(maxrun, run)
    lab, n = ndi.label(dark)
    bw = bh = ba = 0
    for k, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        area = int((lab[sl] == k + 1).sum())
        if area >= 12:
            ww = sl[1].stop - sl[1].start
            hh = sl[0].stop - sl[0].start
            if ww > bw:
                bw, bh, ba = ww, hh, area
    return dict(frac=float(dark.mean()), maxrun=maxrun, blob=(bw, bh, ba), nblob=int(n))


def main():
    if len(sys.argv) > 1 and sys.argv[1] == 'ink':
        for p in sys.argv[2:]:
            im = Image.open(p).convert('RGB')
            hs = []
            for i in range(3):
                A = np.asarray(panel(im, i)).astype(int)
                bb = ink_bbox(A, floor_of(A))
                hs.append(bb[3] - bb[1] + 1 if bb else 0)
            mid, out = hs[1], (hs[0] + hs[2]) / 2
            print('%-46s ink %s  KEY vs outer %+.1f%%' % (os.path.basename(p), hs, 100 * (mid - out) / out))
        return
    rows = [l.split('\t') for l in open('log/facegrids.tsv').read().strip().split('\n')]
    print('%-24s %-4s %-22s %6s %6s %14s' % ('page', 'pan', 'face box', 'dark%', 'maxrun', 'blob w/h/area'))
    for name, path, flag in rows:
        im = Image.open(path).convert('RGB')
        for i, pn in enumerate(('END', 'KEY', 'START')):
            A = np.asarray(panel(im, i)).astype(int)
            box = skin_box(A)
            if not box:
                print('%-24s %-4s %-22s' % (name, pn, 'NO SKIN BOX'))
                continue
            s = band_stats(A, box)
            print('%-24s %-4s %-22s %6.3f %6d %14s %s' % (
                name, pn, '%d,%d,%d,%d' % box, s['frac'], s['maxrun'],
                '%dx%dx%d' % s['blob'], flag))


if __name__ == '__main__':
    main()
