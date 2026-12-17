import json, os
from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.utils import ImageReader
from reportlab.lib.colors import HexColor

gal = json.load(open('/downloads/work/gallery.json'))
by = {g['id']: g for g in gal}
order = ['bench-press', 't-bar-row'] + [g['id'] for g in gal if g['id'] not in ('bench-press', 't-bar-row')]
W, H = landscape(A4)
M = 22
OUT = '/downloads/LOAD-grids-draft.pdf'
c = canvas.Canvas(OUT, pagesize=landscape(A4))
c.setTitle('LOAD exercise pose grids - Draft')

c.setFillColor(HexColor('#111111'))
c.setFont('Helvetica-Bold', 54); c.drawString(M + 12, H - 150, 'Draft')
c.setFont('Helvetica-Bold', 22); c.drawString(M + 12, H - 200, 'LOAD — 36 exercise pose grids')
c.setFont('Helvetica', 14); c.setFillColor(HexColor('#333333'))
lines = ["Each grid: start · key point · end, left to right. Same character, same camera, same equipment.",
         "Expression is still identical in all three cells — this is a pre-regeneration draft, not final art.",
         "Two grids per page, each at full page width.",
         "Dec 13, 2026"]
y = H - 240
for L in lines:
    c.drawString(M + 12, y, L); y -= 20
c.setFont('Helvetica-Bold', 12)
c.drawString(M + 12, y - 14, 'Order: Barbell bench press and T-bar row first, then the rest.')
c.showPage()

IMGW = W - 2*M
def block(gid, top):
    g = by[gid]; path = g['path']
    im = Image.open(path).convert('RGB'); iw, ih = im.size
    jp = '/tmp/jp2_%s.jpg' % gid
    im.save(jp, 'JPEG', quality=92, subsampling=0)
    dh = IMGW * ih / iw
    c.drawImage(ImageReader(jp), M, top - dh, IMGW, dh, preserveAspectRatio=True, mask='auto')
    c.setFillColor(HexColor('#111111')); c.setFont('Helvetica-Bold', 15)
    c.drawCentredString(W/2, top - dh - 17, g['name'])
    c.setFillColor(HexColor('#777777')); c.setFont('Helvetica', 7.5)
    c.drawCentredString(W/2, top - dh - 28, 'start · key point · end')
    return dh + 32

per = 2
for i in range(0, len(order), per):
    chunk = order[i:i+per]
    hs = []
    for gid in chunk:
        im = Image.open(by[gid]['path']); hs.append(IMGW * im.size[1] / im.size[0] + 32)
    total = sum(hs) + 18*(len(chunk)-1)
    top = H/2 + total/2
    for gid, h in zip(chunk, hs):
        used = block(gid, top)
        top -= used + 18
    c.setFillColor(HexColor('#999999')); c.setFont('Helvetica', 7)
    c.drawRightString(W - M, M - 12, 'Draft — %s' % ', '.join(chunk))
    c.showPage()

c.save()
print(OUT, round(os.path.getsize(OUT)/1048576, 2), 'MB', len(order), 'grids')
