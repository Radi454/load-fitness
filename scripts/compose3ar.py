"""Compose a 3-shot exercise grid in Arabic reading order.

Visual order, left to right: END | KEY POINT | START  (the first stage sits on the right,
so the grid reads right to left like the labels). Panels are placed at their native size
with a strip of the plain background between them, and the three stage labels are burnt in
under the panels in Arabic, shaped with Raqm.
"""
import argparse
from PIL import Image, ImageDraw, ImageFont

BG = (236, 236, 236)
FG = (52, 52, 52)
ARF = '/usr/share/fonts/truetype/noto/NotoKufiArabic-Bold.ttf'
ENF = '/usr/local/lib/python3.10/dist-packages/matplotlib/mpl-data/fonts/ttf/DejaVuSans-Bold.ttf'
# labels in the same visual order as the panels below: END | KEY POINT | START
LABELS = ('النهاية', 'نقطة الحركة', 'البداية')
GAP = 24

def compose(start, key, end, out, fs=44, strip=None, name=None, gap=GAP, captions=None):
    # NO baked captions by default (main 17 Dec, from Ibrahim): the stage names are real UI text in the
    # app now, because a baked caption lands at about 6 px at phone width. The three drawings only.
    # Set CAPTIONS=1 in the environment to reproduce an old captioned grid.
    import os as _os
    if captions is None:
        captions = _os.environ.get('CAPTIONS', '0') == '1'

    # visual order, left to right: END | KEY POINT | START  (start sits on the right, so the row
    # reads right to left and the first thing the eye meets on the right is the start shot)
    srcs = [('END', end), ('KEY', key), ('START', start)]
    ims = [Image.open(p).convert('RGB') for _, p in srcs]
    h = max(i.size[1] for i in ims)
    w = sum(i.size[0] for i in ims) + gap * (len(ims) - 1)
    strip = strip if strip is not None else (int(fs * 1.75) if captions else 0)
    # NO Latin text inside the grid, ever: the client's rule is the three Arabic labels only.
    # --name is accepted and ignored so older call sites cannot reintroduce a caption.
    nameh = 0
    canvas = Image.new('RGB', (w, h + strip + nameh), BG)
    x = 0
    for im in ims:
        canvas.paste(im, (x, h - im.size[1]))
        x += im.size[0] + gap
    if not captions:
        canvas.save(out)
        print(out, canvas.size, '(no captions: the app renders the stage names)')
        for tag, _ in srcs:
            print('   %-5s panel in place' % tag)
        return
    d = ImageDraw.Draw(canvas)
    f = ImageFont.truetype(ARF, fs, layout_engine=ImageFont.Layout.RAQM)
    x = 0
    for im, lab in zip(ims, LABELS):
        cx = x + im.size[0] / 2
        bb = d.textbbox((0, 0), lab, font=f, direction='rtl')
        d.text((cx - (bb[2] + bb[0]) / 2, h + (strip - (bb[3] - bb[1])) / 2 - bb[1]),
               lab, font=f, fill=FG, direction='rtl')
        x += im.size[0] + gap
    if name:
        print('   (caption suppressed: grids carry the three Arabic labels only)')
    canvas.save(out)
    print(out, canvas.size)
    for (tag, _), lab in zip(srcs, LABELS):
        print('   %-5s panel -> label %s' % (tag, lab))

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('start'); ap.add_argument('key'); ap.add_argument('end'); ap.add_argument('out')
    ap.add_argument('--fs', type=int, default=44)
    ap.add_argument('--name', default=None)
    a = ap.parse_args()
    compose(a.start, a.key, a.end, a.out, fs=a.fs, name=a.name)
