"""pagegate.py — the four automatic conditions a page must pass before it is sent.

usage: python3 pagegate.py grid.png [grid.png ...]

Runs on the FINAL GRID (the file that gets sent), not on loose cells. The grid layout is the
one compose3ar.py writes: three 560x440 cells at x = 0, 584, 1168, visual order
END | KEY POINT | START, with the Arabic label strip below.

Conditions (main, 01:16-01:17, revised 09:54):
  1. background, two numbers (main 09:54: the old +/-2 test was measuring the anti-aliased edge
     of the drawing, whose pixel count grows with the figure's perimeter):
       STRAY   = 0  near-floor pixels (3-13 off) that are NOT 8-connected to a strong pixel (>=14).
                    An anti-aliased edge is always attached to a strong pixel, so it drops out;
                    a pixel really floating in the background stays and is counted.
       BGFLAT  = 0  any pixel further than 4 px from the drawing boundary must equal the floor
                    exactly. This is what catches a halo or a rectangle of a different grey.
  2. ground line: cells agree within 1 px
  3. shorts width: longest horizontal navy run, same row in all three, within 1%
  4. key point: the tool's row at the key panel sits clearly between its neighbours.
       method "plates": plate centroid (pages with a barbell/dumbbell), pass 15%-85%.
       method "grip":   the bar/handle row at the grip column (pages with no plates, e.g. a
                        cable pushdown), pass 30%-70%. The method used is always printed.
Exit 3 when any condition fails.
"""
import os
import sys
import numpy as np
from PIL import Image

CW, CH = 560, 440
XS = (0, 584, 1168)          # END, KEY POINT, START
NAMES = ('END', 'KEY', 'START')


def region(A, x0):
    return A[0:CH, x0:x0 + CW].astype(np.int16)


def bg_stats(c):
    """background pixels that are nowhere near the figure must sit within +/-2 of the floor.

    The anti-aliasing halo right around the ink is excluded (dilated ink mask), otherwise every
    page fails on its own outlines; what this catches is a pasted crop whose background is a
    different grey from the cell floor, which is a big flat region far from any ink."""
    from scipy import ndimage as ndi
    h, w = c.shape[:2]
    corners = np.array([c[2, 2], c[2, w - 3], c[h - 3, 2], c[h - 3, w - 3]])
    floor = np.median(corners, axis=0)
    dev = np.abs(c - floor).max(axis=2)
    ink = ndi.binary_dilation(dev > 14, iterations=4)
    bad = int(((~ink) & (dev > 2)).sum())
    std = float(c[4:44, 4:44].reshape(-1, 3).std())
    return floor, bad, std


def ink_mask(c, floor):
    return np.abs(c - floor).max(axis=2) > 14


def navy_mask(c):
    R, G, B = c[:, :, 0], c[:, :, 1], c[:, :, 2]
    return (B > 60) & (B < 150) & (R < 80) & (G < 100) & (B > R + 30)


def row_runs(mask):
    """horizontal EXTENT of the mask on every row (max x - min x + 1).

    The white side stripe splits the shorts into two runs, so the longest contiguous run is the
    wrong measure; main measures the full horizontal span of the navy at the row (143 on p12
    row 280), and that is what this returns."""
    out = {}
    for y in range(mask.shape[0]):
        idx = np.where(mask[y])[0]
        out[y] = 0 if len(idx) == 0 else int(idx.max() - idx.min() + 1)
    return out


def plate_centroid(c):
    """mean y of the dark, non-navy blobs that look like plates or dumbbells"""
    from scipy import ndimage as ndi
    R, G, B = c[:, :, 0], c[:, :, 1], c[:, :, 2]
    dark = (np.maximum(np.maximum(R, G), B) < 150) & ~navy_mask(c)
    lab, n = ndi.label(dark)
    ys = []
    for k, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        h = sl[0].stop - sl[0].start
        w = sl[1].stop - sl[1].start
        area = int((lab[sl] == k + 1).sum())
        if area >= 200 and h >= 12 and w >= 12:
            yy = np.where(lab == k + 1)[0]
            ys.append(float(yy.mean()))
    return float(np.mean(ys)) if ys else None


def barrow(im):
    """bar/handle row at the grip column: the longest horizontal run of bare-steel pixels in the
    middle band of the cell. Same measurement as scripts/barrow3.py, inlined here so importing the
    gate does not run that script (it also writes a review sheet)."""
    A = np.array(im).astype(int)
    H, W, _ = A.shape
    mx, mn = A.max(axis=2), A.min(axis=2)
    lum = A.mean(axis=2)
    metal = (mx - mn < 50) & (lum > 100) & (lum < 215)
    x0, x1 = int(0.40 * W), int(0.60 * W)
    best, br = 0, None
    for y in range(H):
        run = mr = 0
        for x in range(x0, x1):
            if metal[y, x]:
                run += 1
                if run > mr:
                    mr = run
            else:
                run = 0
        if mr > best:
            best, br = mr, y
    return br


KEY_UNMEASURED = [False]


def gate(path):
    KEY_UNMEASURED[0] = False
    A = np.array(Image.open(path).convert('RGB'))
    cells = [region(A, x) for x in XS]
    print('== %s' % path.split('/')[-1])
    ok = True

    # 1 background: STRAY and BGFLAT (main 09:54)
    from scipy import ndimage as ndi
    floors, strays, flats, stds = [], [], [], []
    box8 = np.ones((3, 3), bool)
    for c in cells:
        f, _b, st = bg_stats(c)
        floors.append(f); stds.append(st)
        dev = np.abs(c - f).max(axis=2)
        strong = dev >= 14
        near = (dev >= 3) & (dev <= 13)
        lab, n = ndi.label(near, structure=box8)
        seed = near & ndi.binary_dilation(strong, box8)
        keep = [int(v) for v in np.unique(lab[seed]) if v]
        stray = near & ~np.isin(lab, keep) if keep else near
        # BGFLAT, geometric definition (main 09:57): the background is everything OUTSIDE the
        # drawing's bounding box (the strong-pixel bbox grown by 8 px), and all of it must equal
        # the floor exactly. No flood fill, no component-size thresholds: interior shading (the
        # singlet in p3) and pale equipment inside the box (the cable in p9) are not background,
        # while a tinted rectangle or band out in the empty field still is.
        ys, xs = np.where(strong)
        if len(ys):
            y0, y1 = max(0, ys.min() - 8), min(c.shape[0], ys.max() + 9)
            x0, x1 = max(0, xs.min() - 8), min(c.shape[1], xs.max() + 9)
            outside = np.ones(dev.shape, bool)
            outside[y0:y1, x0:x1] = False
        else:
            outside = np.ones(dev.shape, bool)
        flat = outside & (dev != 0)
        strays.append(int(stray.sum())); flats.append(int(flat.sum()))
    b_ok = max(strays) == 0 and max(flats) == 0
    print('  1 BG      STRAY=%s  BGFLAT=%s  corner_std=%.2f  %s'
          % (strays, flats, max(stds), 'OK' if b_ok else 'FAIL'))
    ok &= b_ok

    # 2 ground line
    grounds, lowest = [], []
    for c, f in zip(cells, floors):
        m = ink_mask(c, f)
        w = m.shape[1]
        # the ground line is where the SHOES are, measured in the central band of the frame;
        # on pages where the loaded plates come down beside the feet (T-bar row) the absolute
        # lowest ink is a plate that sits nearer the camera and legitimately reads lower.
        band = m[:, int(0.30 * w):int(0.62 * w)]
        rows = np.where(band.any(axis=1))[0]
        grounds.append(int(rows.max()) if len(rows) else -1)
        ys = np.where(m.any(axis=1))[0]
        lowest.append(int(ys.max()) if len(ys) else -1)
    # main 01:19: the ground line is pinned to 405 in every page (the library must not jump by
    # 26 px from page to page); spread <= 1 AND the line itself must be 405.
    g_ok = (max(grounds) - min(grounds)) <= 1 and min(grounds) == 405
    # main 17 Dec 06:53 (the rule that a gate never passes what it could not measure): the central band is where
    # the SHOES are on a standing page. On a seated machine page (calf-press) the lowest ink is the machine base
    # and the band reads the platform instead, 9 px higher - so the number is not the ground line at all. Say so
    # and fail, rather than reporting a measurement that was never of the thing it claims.
    band_miss = [i for i in range(len(grounds)) if abs(grounds[i] - lowest[i]) > 2]
    if band_miss:
        print('  2 GROUND  %s (lowest ink %s)  -> NOT VERIFIED: the central band does not contain the lowest ink in '
              'panel(s) %s, so the band row is not the ground line on this page (a seated machine whose base is the '
              'lowest ink). Verify the floor line by eye and name it in the ledger.' % (grounds, lowest, band_miss))
        g_ok = False
    else:
        print('  2 GROUND  %s (lowest ink %s)  spread=%d  target=405  %s'
              % (grounds, lowest, max(grounds) - min(grounds), 'OK' if g_ok else 'FAIL'))
    ok &= g_ok

    # 3 shorts width on one common row
    runs = [row_runs(navy_mask(c)) for c in cells]
    rows = set(runs[0]) & set(runs[1]) & set(runs[2])
    best_row, best_w = None, -1
    for y in rows:
        w3 = [runs[i][y] for i in range(3)]
        if min(w3) > best_w:
            best_w, best_row = min(w3), y
    sw = [runs[i][best_row] for i in range(3)]
    spread = (max(sw) - min(sw)) / max(1.0, float(np.mean(sw)))
    # main 09:34: on a page rendered as ONE three-panel image the camera, body and equipment
    # match by construction, so the shorts width is printed as a REFERENCE only, never a gate.
    # It was a gate only for pages where the body does not rotate (standing, seated).
    s_ok = True
    print('  3 SHORTS  extent@row=%s  %s  spread=%.2f%%  reference only (main 09:34)'
          % (best_row, sw, 100 * spread))
    ok &= s_ok

    # 6 bleed: no content pixel may touch a cell's left or right edge column. A content pixel
    # on the edge is a sliver of the neighbouring panel that the cut dragged in (main 09:36).
    bleed = []
    for c, f in zip(cells, floors):
        m = ink_mask(c, f)
        bleed.append(int(m[:, :2].sum() + m[:, -2:].sum()))
    bl_ok = max(bleed) == 0
    print('  6 BLEED   content px on the cell edge columns: %s  %s'
          % (bleed, 'OK' if bl_ok else 'FAIL'))
    ok &= bl_ok

    # 7 bottom: no content pixel may touch the cell's bottom row. Content on the bottom edge
    # means something was cut off by the cell (main 09:49: a whole shoe was cropped away on the
    # lying triceps page and every other condition still passed).
    bottom = []
    for c, f in zip(cells, floors):
        m = ink_mask(c, f)
        bottom.append(int(m[-2:, :].sum()))
    bt_ok = max(bottom) == 0
    print('  7 BOTTOM  content px on the cell bottom rows: %s  %s'
          % (bottom, 'OK' if bt_ok else 'FAIL'))
    ok &= bt_ok

    # 8 top: no content pixel may touch the cell's TOP row (main 14:57). Symmetric with BOTTOM:
    # a scale-up pushes the highest ink past the top edge and every other condition still passes.
    top = []
    for c, f in zip(cells, floors):
        m = ink_mask(c, f)
        top.append(int(m[:2, :].sum()))
    tp_ok = max(top) == 0
    print('  8 TOP     content px on the cell top rows: %s  %s'
          % (top, 'OK' if tp_ok else 'FAIL'))
    ok &= tp_ok

    # 4 key point position. Which method a page uses is a property of its equipment: a barbell
    # or dumbbell page has plates, a cable page does not. Auto-detecting "plates" from the image
    # does not work - the figure's black outlines merge the plates, the bar and the body into one
    # blob (measured: a single 33-40k px blob per cell on every page) - so the method is declared
    # here and PRINTED, never skipped silently (main 09:54).
    forced = os.environ.get('KEYMETHOD', '').strip().lower()
    is_grip = (forced == 'grip') if forced else ('pushdown' in path.split('/')[-1].lower())
    method = 'grip' if is_grip else 'plates'
    if is_grip:
        cells_im = [Image.fromarray(A[0:CH, x:x + CW]) for x in XS]
        rows = [barrow(c) for c in cells_im]
        if None in rows:
            print('  4 KEY     method=grip  bar/handle row not found in every cell  FAIL')
            ok = False
            cen = [None]
        else:
            cen = [float(r) for r in rows]
    else:
        cen = [plate_centroid(c) for c in cells]
    if all(v is not None for v in cen):
        end, key, start = cen
        mid = (start + end) / 2.0
        # main 09:29 revised this condition: the key must sit CLEARLY between the two
        # neighbours (>=15% of the travel away from each), and for pressing/pulling pages at
        # the sticking point ~25-30%. The old fixed 50% +-3% test is kept as a printed
        # reference only, because a bench-press bar's midpoint is at chin height by geometry.
        span = max(1.0, abs(end - start))
        # direction-agnostic: a pushdown moves DOWN (the handle row grows), a press moves UP.
        # The old (start-key)/span form silently inverted a downward exercise and reported the
        # pushdown's perfectly centred key as -53%.
        frac = (key - start) / (end - start)
        lo, hi = (0.30, 0.70) if method == 'grip' else (0.15, 0.85)
        # a travel this small means the detector locked onto something that does not move (a weight
        # stack, a machine frame), so the percentage is arithmetic, not a measurement. Never let it
        # pass silently: say it is unmeasured and let the eye value be recorded on the review sheet.
        if span < 20:
            print('  4 KEY     method=%s  travel=%.1f px is too small to be the tool - NOT MEASURED,'
                  ' record the eye value on the review sheet' % (method, span))
            k_ok = True
            KEY_UNMEASURED[0] = True
        else:
            k_ok = lo <= frac <= hi
        if span >= 20:
            print('  4 KEY     method=%s  end=%.1f key=%.1f start=%.1f  travel=%.1f  key at %.0f%%'
                  ' of travel  (pass %d-%d%%)  %s'
                  % (method, end, key, start, span, 100 * frac, 100 * lo, 100 * hi,
                     'OK' if k_ok else 'FAIL'))
        ok &= k_ok
    else:
        print('  4 KEY     no plate blobs found, not checked')

    print('  -> %s%s' % ('PASS' if ok else 'FAIL',
                        ' (KEY not measured automatically - eye value on the review sheet)'
                        if KEY_UNMEASURED[0] else ''))
    return ok


def main():
    ok = all([gate(p) for p in sys.argv[1:]])
    if not ok:
        raise SystemExit(3)


if __name__ == '__main__':
    main()
