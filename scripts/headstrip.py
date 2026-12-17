#!/usr/bin/env python3
"""headstrip.py <out.png> <cell1> <cell2> <cell3> [zoom]

Builds a comparison strip of the three heads at a common zoom with 10px rulers, so the head height
of each panel can be read off by eye and turned into an explicit per-panel scale.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
F = '/usr/local/lib/python3.10/dist-packages/matplotlib/mpl-data/fonts/ttf/DejaVuSans-Bold.ttf'


def head_box(A, frac=0.42):
    m = np.abs(A.astype(np.int16) - 236).max(axis=2) > 14
    ys, xs = np.where(m)
    y0, y1 = int(ys.min()), int(ys.max())
    x0, x1 = int(xs.min()), int(xs.max())
    h = y1 - y0
    return x0, y0, x1, y0 + int(frac * h)


def main():
    out = sys.argv[1]
    cells = sys.argv[2:5]
    zoom = float(sys.argv[5]) if len(sys.argv) > 5 else 2.0
    ims = [Image.open(c).convert('RGB') for c in cells]
    crops = []
    for im in ims:
        A = np.array(im)
        bx = head_box(A)
        c = im.crop(bx)
        crops.append(c.resize((int(c.size[0] * zoom), int(c.size[1] * zoom)), Image.LANCZOS))
    pad = 12
    W = sum(c.size[0] for c in crops) + pad * 4
    H = max(c.size[1] for c in crops) + 46
    cv = Image.new('RGB', (W, H), (255, 255, 255))
    d = ImageDraw.Draw(cv)
    f = ImageFont.truetype(F, 20)
    x = pad
    for i, c in enumerate(crops):
        cv.paste(c, (x, 40))
        d.text((x, 8), 'panel %d' % (i + 1), font=f, fill=(200, 0, 0))
        # rulers every 10 source px
        step = int(10 * zoom)
        for k in range(0, c.size[1], step):
            col = (255, 0, 0) if (k // step) % 5 == 0 else (200, 200, 200)
            d.line([(x, 40 + k), (x + c.size[0], 40 + k)], fill=col, width=1)
        x += c.size[0] + pad
    cv.save(out)
    print(out, cv.size, 'zoom', zoom)


if __name__ == '__main__':
    main()
