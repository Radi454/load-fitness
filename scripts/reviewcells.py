#!/usr/bin/env python3
"""reviewcells.py <page> <name> <outprefix> <start.png> <key.png> <end.png> [zoom]

Review sheet for a grid built from three separately generated cells (no triptych to split).
The three source panels are stacked VERTICALLY at 100% of their generated pixels, so nothing is
ever scaled down before the eye sees it, and a second sheet repeats the grip band at 1.5x.
Both sheets carry the PDF page number, which is how the client maps a sheet to his verdict.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

F = '/usr/local/lib/python3.10/dist-packages/matplotlib/mpl-data/fonts/ttf/DejaVuSans-Bold.ttf'
AR = '/usr/share/fonts/truetype/noto/NotoKufiArabic-Bold.ttf'
BAND = 74


def header(w, page, name, sub):
    im = Image.new('RGB', (w, BAND), (255, 255, 255))
    d = ImageDraw.Draw(im)
    f1 = ImageFont.truetype(F, 40)
    f2 = ImageFont.truetype(F, 22)
    d.text((14, 4), 'PAGE %s' % page, font=f1, fill=(200, 0, 0))
    d.text((14 + d.textlength('PAGE %s  ' % page, font=f1), 10), name, font=f1, fill=(20, 20, 20))
    d.text((14, 48), sub, font=f2, fill=(80, 80, 80))
    d.line([(0, BAND - 1), (w, BAND - 1)], fill=(200, 0, 0), width=3)
    return im


def main():
    page, name, outprefix = sys.argv[1], sys.argv[2], sys.argv[3]
    srcs = sys.argv[4:7]
    zoom = float(sys.argv[7]) if len(sys.argv) > 7 else 1.5
    tags = ['START', 'KEY POINT', 'END']
    ar = ['البداية', 'نقطة الحركة', 'النهاية']
    ims = [Image.open(p).convert('RGB') for p in srcs]
    lab = 34
    # the sheet must never clip its own header: widen to the header text if the panels are narrow
    _m = ImageDraw.Draw(Image.new('RGB', (10, 10)))
    _f1 = ImageFont.truetype(F, 40); _f2 = ImageFont.truetype(F, 22)
    _sub = '100% native pixels, no rescale'
    _hw = max(_m.textlength('PAGE %s  %s' % (page, name), font=_f1),
              _m.textlength(_sub, font=_f2)) + 28
    W = int(max(max(i.size[0] for i in ims), _hw))
    H = BAND + sum(i.size[1] + lab for i in ims)
    sheet = Image.new('RGB', (W, H), (255, 255, 255))
    sheet.paste(header(W, page, name, _sub), (0, 0))
    d = ImageDraw.Draw(sheet)
    f = ImageFont.truetype(F, 24)
    fa = ImageFont.truetype(AR, 30, layout_engine=ImageFont.Layout.RAQM)
    y = BAND
    for im, t, a in zip(ims, tags, ar):
        d.text((10, y + 4), '%s  %dx%d' % (t, im.size[0], im.size[1]), font=f, fill=(0, 110, 190))
        # (no Arabic caption here: PIL's rtl+anchor combination is unreliable and the grid itself
        # already carries the three Arabic labels)
        y += lab
        sheet.paste(im, (0, y))
        y += im.size[1]
    p1 = '%s-native.png' % outprefix
    sheet.save(p1)
    print(p1, sheet.size)

    # grip band, 1.5x, stacked
    crops = []
    for im in ims:
        w, h = im.size
        c = im.crop((int(w * 0.10), int(h * 0.22), int(w * 0.92), int(h * 0.92)))
        crops.append(c.resize((int(c.size[0] * zoom), int(c.size[1] * zoom)), Image.LANCZOS))
    W2 = int(max(max(c.size[0] for c in crops), _hw))
    H2 = BAND + sum(c.size[1] + lab for c in crops)
    sh = Image.new('RGB', (W2, H2), (255, 255, 255))
    sh.paste(header(W2, page, name, 'grip band at %gx' % zoom), (0, 0))
    d = ImageDraw.Draw(sh)
    y = BAND
    for c, t in zip(crops, tags):
        d.text((10, y + 4), t, font=f, fill=(0, 110, 190))
        y += lab
        sh.paste(c, (0, y))
        y += c.size[1]
    p2 = '%s-grip.png' % outprefix
    sh.save(p2)
    print(p2, sh.size)


if __name__ == '__main__':
    main()
