#!/usr/bin/env python3
"""sheetpage.py <in.png> <out.png> <page> <name> [note]

Stamps the PDF page number and the catalog name onto a review sheet so the client can match a
sheet to his page-by-page verdict. Nothing is resized: the sheet keeps its native pixels and a
header band is added above it.
"""
import sys
from PIL import Image, ImageDraw, ImageFont

F = '/usr/local/lib/python3.10/dist-packages/matplotlib/mpl-data/fonts/ttf/DejaVuSans-Bold.ttf'
FR = '/usr/local/lib/python3.10/dist-packages/matplotlib/mpl-data/fonts/ttf/DejaVuSans.ttf'


def main():
    src, out, page, name = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
    note = sys.argv[5] if len(sys.argv) > 5 else ''
    im = Image.open(src).convert('RGB')
    band = 62
    cv = Image.new('RGB', (im.size[0], im.size[1] + band), (255, 255, 255))
    cv.paste(im, (0, band))
    d = ImageDraw.Draw(cv)
    f1 = ImageFont.truetype(F, 34)
    f2 = ImageFont.truetype(FR, 22)
    d.text((14, 6), 'p.%s' % page, font=f1, fill=(200, 0, 0))
    d.text((14 + d.textlength('p.%s  ' % page, font=f1), 14), name, font=f1, fill=(20, 20, 20))
    if note:
        d.text((14, 42), note, font=f2, fill=(90, 90, 90))
    d.line([(0, band - 1), (cv.size[0], band - 1)], fill=(200, 0, 0), width=2)
    cv.save(out)
    print(out, cv.size)


if __name__ == '__main__':
    main()
