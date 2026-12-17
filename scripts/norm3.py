#!/usr/bin/env python3
"""norm3.py <ex> <p1> <p2> <p3> [CLASS=v|h]
Scale every panel by its own HEAD (black flat-top width), to the median of the set, so the body keeps the same
size and only the tool travels. Feet on a fixed ground line; lying poses centred."""
import sys, json, numpy as np
from PIL import Image
from scipy import ndimage as ndi
from teethface import teeth
BG=236; CW,CH,BD,GAP=560,420,10,14; GROUND=386
def load(p):
    A=np.array(Image.open(p).convert('RGB'),dtype=np.uint8)
    b=np.concatenate([A[:8].reshape(-1,3),A[-8:].reshape(-1,3),A[:,:8].reshape(-1,3),A[:,-8:].reshape(-1,3)])
    cols,counts=np.unique(b,axis=0,return_counts=True); bgc=cols[int(np.argmax(counts))]
    A[np.abs(A.astype(np.int16)-bgc.astype(np.int16)).max(axis=2)<=7]=BG
    return A
def hair(A):
    d=(A.max(axis=2)<85); H=A.shape[0]
    lab,n=ndi.label(d); best=None
    for i,sl in enumerate(ndi.find_objects(lab)):
        if sl is None: continue
        a=int((lab[sl]==i+1).sum()); y0,y1,x0,x1=sl[0].start,sl[0].stop,sl[1].start,sl[1].stop
        w=x1-x0; h=y1-y0
        if a<300: continue
        if not (1.0<w/float(max(h,1))<3.5): continue
        if y0>0.45*H: continue
        if best is None or a>best[0]: best=(a,x0,y0,x1,y1)
    if not best: return None
    a,x0,y0,x1,y1=best
    return dict(w=float(x1-x0),cx=(x0+x1)/2.,top=float(y0))
def smile_head(A):
    t=teeth(A); lab,n=ndi.label(t); H=A.shape[0]; best=None
    for i,sl in enumerate(ndi.find_objects(lab)):
        if sl is None: continue
        a=int((lab[sl]==i+1).sum()); y0,y1,x0,x1=sl[0].start,sl[0].stop,sl[1].start,sl[1].stop
        w=x1-x0; h=y1-y0
        if not (150<=a<=8000): continue
        if not (1.0<w/float(max(h,1))<5.0): continue
        if (y0+y1)/2.>0.62*H: continue
        if best is None or a>best[0]: best=(a,x0,y0,x1,y1)
    if not best: return None
    a,x0,y0,x1,y1=best
    tw=x1-x0; th=y1-y0; cx=(x0+x1)/2.; chin=int(y1+0.55*th)
    far=(np.abs(A.astype(np.int16)-BG).max(axis=2)>30)
    band=far[:, max(0,int(cx-1.2*tw)):int(cx+1.2*tw)]
    rows=np.where(band.any(axis=1))[0]; rows=rows[rows<y0+th]
    top=int(rows.min()) if len(rows) else int(y0)
    return dict(w=float(chin-top)*0.146,cx=cx,top=float(top))
def main():
    ex=sys.argv[1]; files=sys.argv[2:5]; kw=dict(a.split('=') for a in sys.argv[5:] if '=' in a)
    cls=kw.get('CLASS','v')
    panels=[load(f) for f in files]
    anchors=[]
    for A in panels:
        h=hair(A) or smile_head(A)
        anchors.append(h)
    ws=[a['w'] for a in anchors if a]
    if not ws: raise SystemExit('NO_ANCHOR %s'%ex)
    target=float(np.median(ws))
    cells=[]; rep=[]
    for A,h in zip(panels,anchors):
        m=np.abs(A.astype(np.int16)-BG).max(axis=2)>14
        ys,xs=np.where(m)
        s=1.0; src='none'
        if h: s=target/h['w']; src='hair'
        s=min(s, 0.92*CW/float(A.shape[1]), 0.92*CH/float(A.shape[0]))
        nw,nh=max(1,int(round(A.shape[1]*s))),max(1,int(round(A.shape[0]*s)))
        im=Image.fromarray(A).resize((nw,nh),Image.LANCZOS)
        cell=Image.new('RGB',(CW,CH),(BG,BG,BG))
        if cls=='h': px=int(CW/2.-h['cx']*s) if h else (CW-nw)//2; py=int((CH-nh)//2)
        else:
            px=int(CW/2.-h['cx']*s) if h else (CW-nw)//2
            py=int(GROUND-ys.max()*s)
        px=max(-nw+30,min(CW-30,px)); py=max(-nh+30,min(CH-30,py))
        cell.paste(im,(px,py))
        cells.append(np.array(cell)); rep.append({'s':round(s,3),'anchor':src,'w':round(h['w'],1) if h else None,'px':px,'py':py})
    G=np.full((CH+BD*2,CW*3+GAP*2+BD*2,3),236,np.uint8)
    for i,c in enumerate(cells):
        x=BD+i*(CW+GAP); G[BD:BD+CH,x:x+CW]=c
    out='/downloads/gb-%s-grid.png'%ex
    Image.fromarray(G).save(out)
    print(json.dumps({'ex':ex,'target':round(target,1),'cells':rep,'grid':out}))
if __name__=='__main__': main()
