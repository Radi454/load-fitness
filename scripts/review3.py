"""Original-size review sheet for a generated triptych.

Ibrahim's rule: check the drawing at its native size before anything is scaled down for the phone.
Splits the generated image into its three panels, keeps every panel at 100% of its generated pixels,
and adds a 2x zoom of the hand/grip area so the grip can actually be judged. Nothing is resized down.
"""
import sys
from PIL import Image, ImageDraw, ImageFont

F = '/usr/local/lib/python3.10/dist-packages/matplotlib/mpl-data/fonts/ttf/DejaVuSans-Bold.ttf'

def bg_cols(im, bg=236, tol=8, minrun=4):
    import numpy as np
    a = np.asarray(im.convert('RGB')).astype('int16')
    dev = (abs(a - bg).max(axis=2) > tol).sum(axis=0)
    runs, s = [], None
    for x, v in enumerate(dev):
        empty = v <= 2
        if empty and s is None: s = x
        if not empty and s is not None:
            if x - s >= minrun: runs.append((s, x - 1))
            s = None
    if s is not None and len(dev) - s >= minrun: runs.append((s, len(dev) - 1))
    return runs

def split(im):
    W, H = im.size
    runs = bg_cols(im)
    inner = [r for r in runs if r[0] > 0 and r[1] < W - 1]
    inner = sorted(inner, key=lambda r: -(r[1] - r[0]))[:2]
    if len(inner) < 2:
        w = W // 3
        return [im.crop((i * w, 0, (i + 1) * w, H)) for i in range(3)]
    inner = sorted(inner)
    xs = [0] + [int((r[0] + r[1]) / 2) for r in inner] + [W]
    return [im.crop((xs[i], 0, xs[i + 1], H)) for i in range(3)]

def sheet(src, out, zoom=2):
    im = Image.open(src).convert('RGB')
    ps = split(im)
    pad, lab = 10, 26
    H = max(p.size[1] for p in ps)
    W = sum(p.size[0] for p in ps) + pad * (len(ps) + 1)
    top = Image.new('RGB', (W, H + lab + pad), (255, 255, 255))
    d = ImageDraw.Draw(top); f = ImageFont.truetype(F, 18)
    x = pad
    for i, p in enumerate(ps):
        top.paste(p, (x, lab))
        d.text((x + 4, 4), 'panel %d  %dx%d' % (i + 1, p.size[0], p.size[1]), font=f, fill=(190, 0, 0))
        x += p.size[0] + pad
    top.save(out.replace('.png', '-native.png'))
    # grip zooms: lower-middle of each panel at 2x
    zs = []
    for p in ps:
        w, h = p.size
        box = (int(w * 0.15), int(h * 0.35), int(w * 0.85), int(h * 0.85))
        c = p.crop(box)
        zs.append(c.resize((c.size[0] * zoom, c.size[1] * zoom), Image.LANCZOS))
    H2 = max(z.size[1] for z in zs); W2 = sum(z.size[0] for z in zs) + pad * (len(zs) + 1)
    bot = Image.new('RGB', (W2, H2 + lab + pad), (255, 255, 255))
    d = ImageDraw.Draw(bot); x = pad
    for i, z in enumerate(zs):
        bot.paste(z, (x, lab))
        d.text((x + 4, 4), 'panel %d grip x%d' % (i + 1, zoom), font=f, fill=(0, 110, 190))
        x += z.size[0] + pad
    bot.save(out.replace('.png', '-grip.png'))
    print(out.replace('.png', '-native.png'), top.size)
    print(out.replace('.png', '-grip.png'), bot.size)

if __name__ == '__main__':
    sheet(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 2)
