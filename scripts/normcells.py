#!/usr/bin/env python3
"""normcells.py <ex> <p1> <p2> <p3> <outdir> [CLASS=v|h] [ANCHOR=head|bboxw] [TARGET=median|first|<px>] [ALIGN=base|<y>]

Normalises the three panels of one exercise grid and writes them as separate 560x420 cells so
compose3ar.py can lay them out in Arabic reading order (end | key point | start).

Scale anchor:
  ANCHOR=head   (default) every panel is scaled so its head width equals TARGET pixels.
                TARGET=median -> the median head width of the set (a triptych drawn in one frame)
                TARGET=first  -> panel 1's head width (panel 1 is the approved/trusted cell)
  ANCHOR=bboxw  the whole drawing's bbox width is the anchor. Only safe when the widest object is
                rigid across the phases (a barbell spanning the frame); NOT for a pose where the
                arms or the tool change the silhouette.
Vertical placement:
  CLASS=v       feet on the fixed ground line
  CLASS=h       centred on the figure bbox
  ALIGN=base    a rigid dark base (bench slab, machine base, landmine plate) is put at the same y
                in all three cells; this is what keeps a lying pose from drifting up or down.
"""
import sys, json, os
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from teethface import teeth

BG = 236
CW, CH = 560, 420
GROUND = 386


def load(p):
    """Flatten the model's background to the grid colour 236. The generated backgrounds are not
    exactly 236: they carry a faint gradient (measured 229-235), which would show up as a pale
    rectangle once the panel is pasted on a 236 cell. The reference colour is the median of a
    border ring, and only pixels within 9 of it are flattened, so a soft ground shadow
    (~15-20 darker) survives."""
    A = np.array(Image.open(p).convert('RGB'), dtype=np.uint8)
    b = np.concatenate([A[:10].reshape(-1, 3), A[-10:].reshape(-1, 3),
                        A[:, :10].reshape(-1, 3), A[:, -10:].reshape(-1, 3)])
    cols, counts = np.unique(b, axis=0, return_counts=True)
    bgc = cols[int(np.argmax(counts))].astype(np.int16)
    A[np.abs(A.astype(np.int16) - bgc).max(axis=2) <= 9] = BG
    return A


def hair(A):
    d = (A.max(axis=2) < 85)
    H = A.shape[0]
    lab, n = ndi.label(d)
    best = None
    for i, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        a = int((lab[sl] == i + 1).sum())
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        w, h = x1 - x0, y1 - y0
        if a < 300:
            continue
        if not (1.0 < w / float(max(h, 1)) < 3.5):
            continue
        if y0 > 0.45 * H:
            continue
        if h > 0.30 * H:
            continue
        if best is None or a > best[0]:
            best = (a, x0, y0, x1, y1)
    if not best:
        return None
    a, x0, y0, x1, y1 = best
    return dict(w=float(x1 - x0), cx=(x0 + x1) / 2., top=float(y0))


def smile_head(A):
    t = teeth(A)
    lab, n = ndi.label(t)
    H = A.shape[0]
    best = None
    for i, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        a = int((lab[sl] == i + 1).sum())
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        w, h = x1 - x0, y1 - y0
        if not (150 <= a <= 8000):
            continue
        if not (1.0 < w / float(max(h, 1)) < 5.0):
            continue
        if (y0 + y1) / 2. > 0.62 * H:
            continue
        if best is None or a > best[0]:
            best = (a, x0, y0, x1, y1)
    if not best:
        return None
    a, x0, y0, x1, y1 = best
    tw = x1 - x0
    th = y1 - y0
    cx = (x0 + x1) / 2.
    chin = int(y1 + 0.55 * th)
    far = (np.abs(A.astype(np.int16) - BG).max(axis=2) > 30)
    band = far[:, max(0, int(cx - 1.2 * tw)):int(cx + 1.2 * tw)]
    rows = np.where(band.any(axis=1))[0]
    rows = rows[rows < y0 + th]
    top = int(rows.min()) if len(rows) else int(y0)
    return dict(w=float(chin - top) * 0.146, cx=cx, top=float(top))


def base_y0(A):
    """top edge of the biggest dark blob in the lower part of the panel: bench slab, machine base,
    landmine plate. Rigid: it does not move when the limbs or the tool travel."""
    H, W = A.shape[:2]
    d = (A.max(axis=2) < 85)
    d = ndi.binary_opening(d, np.ones((2, 2)))
    lab, n = ndi.label(d)
    best = None
    for i, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        a = int((lab[sl] == i + 1).sum())
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        w, h = x1 - x0, y1 - y0
        if a < 800 or y0 < 0.35 * H or w < 0.15 * W:
            continue
        if w / float(max(h, 1)) < 1.4:
            continue
        if best is None or a > best[0]:
            best = (a, y0, y1, x0, x1)
    return best


REF_SKIN = 300.0      # library reference: skin mask height (forehead to ankle) in a 420 px cell
REF_TOL = 0.02        # a cell outside +-2% of the reference is REJECTED before composition


def skin_h(A):
    """skin height: full vertical extent of the skin mask (top of the skin to the lowest skin).

    This is the ONLY measure main keeps as the library reference (2026-12-14 00:50): every local
    measure in this pipeline wobbles 3-5% (face width 9-19%, shorts height 4.8-6.3%, waist to ankle
    3.0-3.6%) while the full skin extent holds to 0.7% / 0.3% on the delivered p09/p10. The forehead
    rule was tried and measured noisier (p09 7.5%), so it is NOT used.
    """
    R = A[:, :, 0].astype(np.int16); G = A[:, :, 1].astype(np.int16); B = A[:, :, 2].astype(np.int16)
    m = (R > 95) & (R > G + 14) & (G >= B - 6) & (R - B > 26)
    ys, xs = np.where(m)
    if len(ys) == 0:
        return None
    return float(ys.max() - ys.min() + 1)


def head_w(A):
    """head width: the widest horizontal extent of the skin blob that carries the face.

    Width needs no chin and no hair/outline separation, which is why main picked it over height
    (2026-12-14 00:45). The blob must be near the top of the frame and roughly head-shaped; if
    nothing qualifies the function returns None and the caller must print NONE rather than guess.
    """
    R = A[:, :, 0].astype(np.int16); G = A[:, :, 1].astype(np.int16); B = A[:, :, 2].astype(np.int16)
    d = (R > 95) & (R > G + 14) & (G >= B - 6) & (R - B > 26)
    H = A.shape[0]
    lab, n = ndi.label(d)
    best = None
    for i, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        a = int((lab[sl] == i + 1).sum())
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        w, h = x1 - x0, y1 - y0
        if a < 0.0015 * H * A.shape[1] or h < 10:
            continue
        if not (0.45 < w / float(h) < 1.6):
            continue
        if best is None or y0 < best[1]:
            best = (w, y0)
    return float(best[0]) if best else None


def main():
    ex, files, outdir = sys.argv[1], sys.argv[2:5], sys.argv[5]
    kw = dict(a.split('=', 1) for a in sys.argv[6:] if '=' in a)
    global CW, CH, GROUND
    CW = int(kw.get('CW', CW))
    CH = int(kw.get('CH', CH))
    GROUND = CH - 34          # the ground line keeps its 34 px foot margin when the cell grows
    cls = kw.get('CLASS', 'v')
    anchor = kw.get('ANCHOR', 'head')
    mode = kw.get('TARGET', 'median')
    align = kw.get('ALIGN', '')

    panels = [load(f) for f in files]
    anchors = [hair(A) or smile_head(A) for A in panels]
    bboxes = []
    for A in panels:
        m = np.abs(A.astype(np.int16) - BG).max(axis=2) > 14
        ys, xs = np.where(m)
        bboxes.append((int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())))

    target = None
    if anchor == 'uniform':
        pass                      # one shared scale: no per-panel anchor is needed at all
    elif anchor == 'bboxw':
        bx0, by0, bx1, by1 = bboxes[0]
        bw1 = float(bx1 - bx0)
        s1 = min(0.90 * CW / bw1, 0.95 * CH / float(panels[0].shape[0]))
        target = bw1 * s1
    else:
        ws = [a['w'] for a in anchors if a]
        if not ws:
            raise SystemExit('NO_ANCHOR %s' % ex)
        if mode == 'first':
            if not anchors[0]:
                raise SystemExit('NO_ANCHOR_PANEL1 %s' % ex)
            target = float(anchors[0]['w'])
        elif mode == 'median':
            target = float(np.median(ws))
        else:
            target = float(mode)

    bases = [base_y0(A) for A in panels] if align else [None] * 3
    if align == 'base':
        tgt_y = bases[0][1] if bases[0] else None
    elif align:
        tgt_y = float(align)
    else:
        tgt_y = None

    os.makedirs(outdir, exist_ok=True)
    # a figure standing on the fixed ground line must still clear the top of the cell:
    # the tallest panel in the set sets one shared cap, so all three cells keep the same scale
    max_h = max(b[3] - b[1] for b in bboxes)
    # 3% clear margin inside the cell on every side (gate4 checks 3% of the short side, and
    # the panel extraction in gate4 is off by a pixel or two, so keep a real 20 px on top)
    cap = (GROUND - 20) / float(max_h) if cls != 'h' else None
    # ANCHOR=uniform: one scale for all three panels. The panels of a triptych are drawn in one
    # frame at one camera, so any size difference between them is a drawing defect that the grid
    # must SHOW rather than hide behind a per-panel rescale.
    uni = None
    if anchor == 'uniform':
        fits = []
        for A, b in zip(panels, bboxes):
            f = min(CW / float(A.shape[1]), CH / float(A.shape[0]))
            if cap:
                f = min(f, cap)
            fits.append(f)
        uni = min(fits)
    # ---- library reference: one body size across every grid -------------------------------
    # predicted skin height in the cell = source skin height * that panel's scale, so the page
    # multiplier can be solved before anything is rendered.
    skin_src = [skin_h(A) for A in panels]
    ref_target = float(kw.get('SKIN', REF_SKIN))
    mult_page = 1.0
    if 'SKIN' not in kw or float(kw.get('SKIN', 0)) > 0:
        pass
    # per-panel base scale, before the library reference is applied
    scales, srcs = [], []
    for i, (A, h) in enumerate(zip(panels, anchors)):
        bx0, by0, bx1, by1 = bboxes[i]
        Hp, Wp = float(A.shape[0]), float(A.shape[1])
        if anchor == 'uniform':
            sc = uni; src = 'uniform'
        elif anchor == 'bboxw':
            sc = min(target / float(max(bx1 - bx0, 1)), 0.95 * CW / Wp, 0.95 * CH / Hp)
            if cap: sc = min(sc, cap)
            src = 'bboxw'
        elif h and target and anchor == 'head':
            sc = min(target / h['w'], CW / Wp, CH / Hp)
            if cap: sc = min(sc, cap)
            src = 'head'
        else:
            sc = min(1.0, CW / Wp, CH / Hp)
            src = 'none'
        if kw.get('SCALE'):
            mult = float(kw['SCALE'].split(',')[i])
            sc = sc * mult; src = src + '*%g' % mult
        scales.append(sc); srcs.append(src)

    # ---- library reference: one body size across every grid -------------------------------
    # skin height in the cell = source skin height * that panel's scale, so the page multiplier is
    # solved before anything is rendered. No eyeballing and no per-page negotiation.
    ref_target = float(kw.get('SKIN', REF_SKIN))
    skin_src = [skin_h(A) for A in panels]
    pred = [skin_src[i] * scales[i] for i in range(3)]
    mult_page = 1.0
    if ref_target and ref_target > 0 and all(pred):
        med = float(np.median(pred))
        if med > 0:
            mult_page = ref_target / med
            if abs(mult_page - 1.0) <= 0.005:
                mult_page = 1.0
            else:
                scales = [sc * mult_page for sc in scales]
                srcs = [sr + '@ref%g' % mult_page for sr in srcs]

    rep = []
    for i, (A, h) in enumerate(zip(panels, anchors)):
        bx0, by0, bx1, by1 = bboxes[i]
        bcx, bcy = (bx0 + bx1) / 2., (by0 + by1) / 2.
        Hp, Wp = float(A.shape[0]), float(A.shape[1])
        s = scales[i]
        nw, nh = max(1, int(round(Wp * s))), max(1, int(round(Hp * s)))
        im = Image.fromarray(A).resize((nw, nh), Image.LANCZOS)
        cell = Image.new('RGB', (CW, CH), (BG, BG, BG))
        px = int(CW / 2. - bcx * s)
        if tgt_y is not None and bases[i]:
            py = int(round(tgt_y - bases[i][1] * s))
        elif cls == 'h':
            py = int(CH / 2. - bcy * s)
        else:
            py = int(GROUND - by1 * s)
        px = max(-nw + 30, min(CW - 30, px))
        py = max(-nh + 30, min(CH - 30, py))
        cell.paste(im, (px, py))
        out = os.path.join(outdir, '%s-%d.png' % (ex, i + 1))
        cell.save(out)
        rep.append({'cell': out, 's': round(s, 4), 'anchor': srcs[i],
                    'w': round(h['w'], 1) if h else None, 'px': px, 'py': py,
                    'bbox': [bx0, by0, bx1, by1],
                    'base_y0': bases[i][1] if bases[i] else None})

    # verify on the rendered cells and refuse to hand a grid over that is off the reference
    got = []
    for r in rep:
        A = np.array(Image.open(r['cell']).convert('RGB'), dtype=np.int16)
        got.append(skin_h(A))
    devs = [round((g - ref_target) / ref_target, 4) if (g and ref_target) else None for g in got]
    print(json.dumps({'ex': ex, 'target': round(target, 1) if target else None,
                      'ref_skin': ref_target, 'page_mult': round(mult_page, 4),
                      'skin': [round(g, 1) if g else None for g in got], 'dev': devs,
                      'cells': rep}))
    hw = [head_w(np.array(Image.open(r['cell']).convert('RGB'), dtype=np.int16)) for r in rep]
    print('HEADW %s %s' % (ex, ['%.0f' % x if x else 'NONE' for x in hw]))
    if ref_target and ref_target > 0 and any(d is None or abs(d) > REF_TOL for d in devs):
        print('REJECT %s: skin height off the library reference by more than %d%%' % (ex, int(REF_TOL * 100)))
        raise SystemExit(3)


if __name__ == '__main__':
    main()
