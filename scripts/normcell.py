"""normcell.py — scale one cell about the ground line, for the head-height normalisation.

main 09:52: three pose classes, each to its own target:
  standing / seated   -> head height above the ground 300 px
  lying on a bench    -> 180 px
  bent-over t-bar row -> 381 px
Any page needing more than 15% stops and is reported instead of being applied.

The scale is applied about the GROUND row, so the ground line stays at 405, and about the figure's
horizontal centre, so the figure stays centred. One scale per PAGE (never per panel): the three
panels of a page are the same person at the same camera distance, so scaling them differently
would make the character change size inside a single grid.

Resampling leaves a 1-2 px antialiased halo around the figure and moves the ground row by a pixel
or two, which the gates rightly reject. So after scaling the cell is re-flattened to the cell floor
and re-anchored on the ground row exactly the way panel_split builds it.

What this does NOT do: it does not fix a head drawn at the wrong height inside one panel. A uniform
scale multiplies every head height by the same factor, so a panel whose head sits 25 px low stays
25 px low against its neighbours (and grows to 28 px at x1.118). That is a source-drawing error and
needs a re-render, not a scale.
"""
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

FLOOR = 236


def flatten(A, floor=FLOOR):
    """Same classification panel_split uses: tight snap, then the border-connected class."""
    A = A.copy()
    q = (A[::2, ::2] // 2 * 2).reshape(-1, 3)
    vals, cnts = np.unique(q, axis=0, return_counts=True)
    bg = vals[int(np.argmax(cnts))]
    A[np.abs(A - bg).max(axis=2) <= 12] = floor
    mask = np.abs(A - bg).max(axis=2) <= 40
    lab, n = ndi.label(mask)
    rim = np.concatenate([lab[0, :], lab[-1, :], lab[:, 0], lab[:, -1]])
    rim = set(int(v) for v in np.unique(rim) if v)
    if rim:
        A[np.isin(lab, list(rim))] = floor
    A[np.abs(A - np.array([floor] * 3)).max(axis=2) <= 3] = floor
    return A


def _bbox(A, floor=FLOOR, thr=40):
    m = np.abs(A - np.array([floor] * 3)).max(axis=2) > thr
    rows = np.where(m.sum(axis=1) > 4)[0]
    cols = np.where(m.sum(axis=0) > 4)[0]
    if not len(rows) or not len(cols):
        return None
    return int(cols.min()), int(rows.min()), int(cols.max()), int(rows.max())


def norm_cell(path, s, ground=405, out=None, floor=FLOOR):
    """Scale a cell by s about (figure centre x, ground row), then re-flatten and re-anchor."""
    if abs(s - 1.0) < 1e-9:
        # nothing to do: a page already on target must not be resampled or re-flattened
        return path
    im = Image.open(path).convert('RGB')
    CW, CH = im.size
    A0 = np.array(im).astype(int)
    b = _bbox(A0, floor)
    xc = (b[0] + b[2]) // 2 if b else CW // 2
    nw, nh = max(1, int(round(CW * s))), max(1, int(round(CH * s)))
    big = im.resize((nw, nh), Image.LANCZOS)
    cell = Image.new('RGB', (CW, CH), (floor,) * 3)
    cell.paste(big, (int(round(xc - xc * s)), int(round(ground - ground * s))))
    A = flatten(np.array(cell).astype(int), floor)

    # re-anchor: lowest real ink in the central band must land on the ground row
    ink = np.abs(A - np.array([floor] * 3)).max(axis=2) > 14
    band = ink[:, int(0.30 * CW):int(0.62 * CW)]
    rows = np.where(band.any(axis=1))[0]
    if len(rows):
        dy = ground - int(rows.max())
        if dy:
            moved = np.full_like(A, floor)
            ys = slice(max(0, dy), min(CH, CH + dy))
            yd = slice(max(0, -dy), min(CH, CH - dy))
            moved[ys] = A[yd]
            A = moved

    # resampling can leave a single pale pixel floating in the background, which the gate counts
    # as STRAY. Snap any near-floor pixel (<=13 off) that has no strong pixel (>=14) next to it:
    # a real edge pixel always touches one, so only genuine strays are removed.
    dev = np.abs(A - np.array([floor] * 3)).max(axis=2)
    stray = (dev >= 3) & (dev <= 13) & ~ndi.binary_dilation(dev >= 14, np.ones((3, 3), bool))
    A[stray] = floor

    cell = Image.fromarray(A.astype(np.uint8))
    for seed in ((0, 0), (CW - 1, 0), (0, CH - 1), (CW - 1, CH - 1)):
        ImageDraw.floodfill(cell, seed, (floor,) * 3, thresh=25)
    out = out or path.replace('.png', '-n%d.png' % int(round(s * 1000)))
    cell.save(out)
    return out
