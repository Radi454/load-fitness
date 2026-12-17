"""Start/end consistency check for 3-panel grids.
A rep loop returns to the start, so panel 3 must match panel 1 in pose and in tool height.
The two panels are first aligned on their own silhouette bounding-box centre (so a small
centring difference is not counted), then compared:
  IoU    shape overlap of the two silhouettes
  dcy    centroid height difference as a fraction of the panel height  (tool/bar height drift)
  dh     silhouette height difference as a fraction of the panel height
  dprof  worst difference between the vertical mass profiles, as a fraction of the panel height
A grid whose end shot drifted from the start shot is FLAGGED for regeneration."""
import sys
from PIL import Image
import numpy as np

PW, GAP, BG = 560, 24, 236
def panels(path):
    im = np.asarray(Image.open(path).convert('RGB')).astype(np.int16)
    if im.shape[1] < 3*PW:
        raise SystemExit('unexpected width %s' % (im.shape,))
    return [im[:, i*(PW+GAP):i*(PW+GAP)+PW] for i in range(3)]
def mask(p):
    return np.abs(p - BG).max(axis=2) > 8
def shift(m, dy, dx):
    out = np.zeros_like(m)
    H, W = m.shape
    ys0, ys1 = max(0, dy), min(H, H+dy)
    xs0, xs1 = max(0, dx), min(W, W+dx)
    out[ys0:ys1, xs0:xs1] = m[ys0-dy:ys1-dy, xs0-dx:xs1-dx]
    return out
def centred(m):
    ys, xs = np.nonzero(m)
    cy, cx = int(round(ys.mean())), int(round(xs.mean()))
    return shift(m, m.shape[0]//2-cy, m.shape[1]//2-cx)
def vprof(m):
    r = m.sum(axis=1).astype(float)
    return r / max(r.sum(), 1)
def check(path, iou_min=0.86, dcy_max=0.03, dh_max=0.05, dprof_max=0.06, verbose=True):
    ps = panels(path)
    m1, m3 = mask(ps[0]), mask(ps[2])
    s1 = (np.nonzero(m1)[0].mean(), np.nonzero(m1)[1].mean())
    s3 = (np.nonzero(m3)[0].mean(), np.nonzero(m3)[1].mean())
    dcy = (s3[0]-s1[0])/PW; dx = (s3[1]-s1[1])/PW
    h1 = np.ptp(np.nonzero(m1)[0]); h3 = np.ptp(np.nonzero(m3)[0])
    dh = abs(h3-h1)/max(h1, 1)
    a1, a3 = centred(m1), centred(m3)
    iou = (a1 & a3).sum()/max((a1 | a3).sum(), 1)
    dprof = float(np.abs(vprof(a1)-vprof(a3)).max())
    # verdict from the geometry that a rep loop must preserve: centroid drift, height drift and the
    # vertical mass profile. IoU stays computed and printed as a reference number only - on
    # expression-only end cells and on cells with a cable/machine in frame it is dominated by the
    # outline of the tool, not by pose drift (main, 00:31: keep IoU, do not gate on it).
    ok = (abs(dcy) <= dcy_max) and (dh <= dh_max) and (dprof <= dprof_max)
    r = dict(file=path.split('/')[-1], iou=round(float(iou), 3), dcy=round(float(dcy), 3),
             dx=round(float(dx), 3), dh=round(float(dh), 3), dprof=round(dprof, 3), ok=bool(ok))
    if verbose:
        print("%-44s dcy=%+.3f dh=%.3f dprof=%.3f  %-4s  [IoU=%.3f ref]" % (r['file'], dcy, dh, dprof, 'ok' if ok else 'FLAG', iou))
    return r
def overlay(path, out):
    from PIL import Image
    ps = panels(path)
    m1 = centred(mask(ps[0])); m3 = centred(mask(ps[2]))
    o = np.full(m1.shape + (3,), 255, np.uint8)
    o[m1 & ~m3] = [220, 40, 40]; o[m3 & ~m1] = [40, 140, 60]; o[m1 & m3] = [30, 30, 30]
    Image.fromarray(o).save(out)
if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    odir = None
    for a in sys.argv[1:]:
        if a.startswith('--overlay='): odir = a.split('=', 1)[1]
    import os
    res = []
    for p in args:
        r = check(p); res.append(r)
        if odir and not r['ok']:
            os.makedirs(odir, exist_ok=True)
            overlay(p, os.path.join(odir, 'ov_' + r['file']))
    print('\nstart/end drift is red (start only) vs green (end only); black = both')
    bad = [r['file'] for r in res if not r['ok']]
    print("\n%d of %d flagged%s" % (len(bad), len(res), (': ' + ', '.join(bad)) if bad else ''))
