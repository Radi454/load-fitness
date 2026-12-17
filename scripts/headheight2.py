"""headheight2.py — crown row per cell via the FACE, found by its eyes (main 09:50, no files touched).

A square-ish skin blob is only accepted as a face when it contains dark eye/eyebrow pixels inside
its own box. A hand or a foot has no such features, which is what made the first attempt read the
hands on the pressing pages and the feet on the lying page.

head height = GROUND(405) - crown row, crown = face box top minus the hair cap thickness
(the hair above the face box, measured on the same column range).
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

GROUND = 405


def analyse(cell):
    A = np.array(cell.convert('RGB')).astype(int)
    H, W, _ = A.shape
    R, G, B = A[:, :, 0], A[:, :, 1], A[:, :, 2]
    lum = A.mean(axis=2)
    skin = (R > 95) & (R > G + 14) & (G >= B - 6) & (R - B > 26)
    dark = lum < 110
    lab, n = ndi.label(skin)
    cands = []
    for i, sl in enumerate(ndi.find_objects(lab), 1):
        if sl is None:
            continue
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        w, h = x1 - x0, y1 - y0
        if not (25 <= w <= 140 and 18 <= h <= 110):
            continue
        if not (0.45 < w / float(h) < 2.2):
            continue
        area = int((lab[sl] == i).sum())
        if area < 500:
            continue
        # eyes: dark pixels inside the upper 65% of the face box, inside the box
        yy0, yy1 = y0 + int(0.12 * h), y0 + int(0.65 * h)
        box_dark = dark[yy0:yy1, x0 + int(0.10 * w):x1 - int(0.10 * w)]
        eyes = int(box_dark.sum())
        if eyes < 25:
            continue
        # hair cap directly above the face box, same column range
        top = y0
        for y in range(y0 - 1, max(-1, y0 - 40), -1):
            seg = dark[y, x0:x1]
            if seg.sum() >= max(4, int(0.35 * w)):
                top = y
            else:
                break
        cands.append((y0, x0, y0, x1, y1, w, h, eyes, top))
    cands.sort()
    return cands


def _cli():
    for p in sys.argv[1:]:
        im = Image.open(p).convert('RGB')
        W, H = im.size
        cw = W // 3
        out = []
        for k in range(3):
            cell = im.crop((k * cw, 0, (k + 1) * cw, H))
            c = analyse(cell)
            if c:
                y0, x0, _, x1, y1, w, h, eyes, top = c[0]
                out.append((top, GROUND - top, w, h, eyes))
            else:
                out.append(None)
        print('%-34s' % p.split('/')[-1], end=' ')
        for o in out:
            print(('crown %s h %s w %s eyes %s | ' % (o[0], o[1], o[2], o[4])) if o else 'none | ', end='')
        print()


if __name__ == '__main__':
    _cli()
