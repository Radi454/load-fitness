#!/usr/bin/env python3
"""headmeas.py <out.png> <panel1> <panel2> <panel3>

Builds a 4x head-comparison strip with a labelled ruler so the head can be measured by eye at a
zoom where one source pixel is four output pixels. Each panel is cropped around its hair blob
(largest near-black blob in the upper half), upscaled 4x with LANCZOS, and overlaid with
horizontal lines every 10 source pixels (thicker every 50) labelled on the left, and vertical
lines every 10 source pixels labelled along the top. The numbers are source pixels measured from
the top-left of that crop, so the head height and the eye-line width can be read straight off.

Nothing is rescaled to a common size: all three crops get the same 4x, so comparing them is
comparing the model's own pixels.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi

BG = 236
Z = 4
FONT = '/usr/local/lib/python3.10/dist-packages/matplotlib/mpl-data/fonts/ttf/DejaVuSans-Bold.ttf'


def flat(p):
    A = np.array(Image.open(p).convert('RGB'), dtype=np.uint8)
    b = np.concatenate([A[:10].reshape(-1, 3), A[-10:].reshape(-1, 3),
                        A[:, :10].reshape(-1, 3), A[:, -10:].reshape(-1, 3)])
    cols, counts = np.unique(b, axis=0, return_counts=True)
    bgc = cols[int(np.argmax(counts))].astype(np.int16)
    A[np.abs(A.astype(np.int16) - bgc).max(axis=2) <= 9] = BG
    return A


def hairbox(A):
    R = A[:, :, 0].astype(np.int16); G = A[:, :, 1].astype(np.int16); B = A[:, :, 2].astype(np.int16)
    d = (R > 95) & (R > G + 14) & (G >= B - 6) & (R - B > 26)
    H = A.shape[0]
    d[int(0.55 * H):] = False
    lab, n = ndi.label(d)
    best = None
    for i, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        a = int((lab[sl] == i + 1).sum())
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        w, h = x1 - x0, y1 - y0
        if a < 0.0015 * A.shape[0] * A.shape[1] or h < 10:
            continue
        if not (0.45 < w / float(h) < 1.6):
            continue
        if best is None or y0 < best[1]:
            best = (x0, y0, x1, y1, a)
    return best


def crop(A, box):
    x0, y0, x1, y1, a = box
    hw = x1 - x0
    padx = max(30, int(0.55 * hw))
    cx0 = max(0, x0 - padx)
    cx1 = min(A.shape[1], x1 + padx)
    cy0 = max(0, y0 - 18)
    cy1 = min(A.shape[0], y0 + int(3.1 * hw))
    return A[cy0:cy1, cx0:cx1], (cx0, cy0)


def ruler(img, origin, tag):
    w, h = img.size
    out = img.resize((w * Z, h * Z), Image.LANCZOS)
    lab = 64
    sh = Image.new('RGB', (out.size[0] + lab, out.size[1] + 30), (250, 250, 250))
    sh.paste(out, (lab, 30))
    d = ImageDraw.Draw(sh)
    f = ImageFont.truetype(FONT, 13)
    d.text((4, 4), tag, font=f, fill=(0, 0, 0))
    # horizontal lines every 10 source px
    for sy in range(0, h, 10):
        yy = 30 + sy * Z
        col = (200, 40, 40) if sy % 50 == 0 else (215, 215, 215)
        d.line([(lab, yy), (lab + w * Z, yy)], fill=col, width=1)
        if sy % 20 == 0:
            d.text((2, yy - 6), str(sy), font=f, fill=(0, 0, 0))
    for sx in range(0, w, 10):
        xx = lab + sx * Z
        col = (40, 40, 200) if sx % 50 == 0 else (225, 225, 225)
        d.line([(xx, 30), (xx, 30 + h * Z)], fill=col, width=1)
        if sx % 20 == 0:
            d.text((xx - 6, 14), str(sx), font=f, fill=(0, 0, 0))
    return sh


def main():
    out = sys.argv[1]
    panels = sys.argv[2:5]
    shards = []
    for i, p in enumerate(panels):
        A = flat(p)
        box = hairbox(A)
        if box is None:
            print('no head blob in', p)
            continue
        C, org = crop(A, box)
        print('%s hairblob x%d-%d y%d-%d  w=%d h=%d' % (p, box[0], box[2], box[1], box[3],
                                                        box[2] - box[0], box[3] - box[1]))
        shards.append(ruler(Image.fromarray(C), org, 'panel %d' % (i + 1)))
    W = sum(s.size[0] for s in shards) + 12 * (len(shards) - 1)
    H = max(s.size[1] for s in shards)
    sheet = Image.new('RGB', (W, H), (255, 255, 255))
    x = 0
    for s in shards:
        sheet.paste(s, (x, 0))
        x += s.size[0] + 12
    sheet.save(out)
    print(out, sheet.size)


if __name__ == '__main__':
    main()
