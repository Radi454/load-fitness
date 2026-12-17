#!/usr/bin/env python3
"""pipeline14: erase the phase's own head, then paste the master head at a COMPUTED scale so head length is
identical in every cell.  usage: pipeline11.py <ex-id> <ref> <master> <mid> <end> [k=1] [n=x0,y0,x1,y1]
   k=1  -> paste the master head at its own size in every cell (equal head length, spread 0%)
"""
import sys, json, numpy as np
from PIL import Image
from scipy import ndimage as ndi
from teethface import face as teeth_face, face_norm
BG=236; CW,CH=560,420
import os
SIL=os.environ.get('SIL','1')=='1'
def skin(a):
    R,G,B=a[:,:,0],a[:,:,1],a[:,:,2]
    return (R>195)&(G>130)&(G<230)&(B>95)&(B<205)
def load(p):
    A=np.array(Image.open(p).convert('RGB'),dtype=np.uint8)
    b=np.concatenate([A[:8].reshape(-1,3),A[-8:].reshape(-1,3),A[:,:8].reshape(-1,3),A[:,-8:].reshape(-1,3)])
    cols,counts=np.unique(b,axis=0,return_counts=True)
    bgc=cols[int(np.argmax(counts))]
    d=np.abs(A.astype(np.int16)-bgc.astype(np.int16)).max(axis=2)
    A[d<=7]=BG
    return A
def fg(A,thr=14):
    d=np.abs(A.astype(np.int16)-BG).max(axis=2); m=d>thr
    lab,n=ndi.label(m)
    if n==0: return m
    s=ndi.sum(m,lab,range(1,n+1))
    return np.isin(lab,[i+1 for i,x in enumerate(s) if x>1200])
def head_top(A,mf):
    m=fg(A); w=mf[2]-mf[0]
    x0=max(0,int(mf[0]-0.25*w)); x1=min(A.shape[1],int(mf[2]+0.25*w))
    y=int(mf[1]); top=int(mf[1]); miss=0; lim=max(0,int(mf[1]-0.45*(mf[3]-mf[1])))
    while y>lim and miss<6:
        y-=1
        if m[y,x0:x1].any(): top=y; miss=0
        else: miss+=1
    return top
def ell(shape,cx,cy,rx,ry):
    yy,xx=np.mgrid[0:shape[0],0:shape[1]]
    return (((xx-cx)/rx)**2+((yy-cy)/ry)**2)<=1.0
def shoulder_run(A,mf,hl):
    m=fg(A); cx=int((mf[0]+mf[2])/2.); best=0
    for ff in (0.10,0.18,0.26,0.34,0.42):
        y=int(mf[3]+ff*hl)
        if y>=m.shape[0] or not m[y,cx]: continue
        x0=cx
        while x0>0 and m[y,x0-1]: x0-=1
        x1=cx
        while x1<m.shape[1]-1 and m[y,x1+1]: x1+=1
        best=max(best,x1-x0+1)
    return best
import masterhead
from teethface import teeth as _teeth
from scipy import ndimage as _ndi

def face_box(A):
    """the smile is the topmost big white blob in the head zone: use it as the face anchor"""
    t=_teeth(A); lab,n=_ndi.label(t); H=A.shape[0]; best=None
    for i,sl in enumerate(_ndi.find_objects(lab)):
        if sl is None: continue
        a=int((lab[sl]==i+1).sum()); y0,y1,x0,x1=sl[0].start,sl[0].stop,sl[1].start,sl[1].stop
        w=x1-x0; h=y1-y0
        if not (150<=a<=6000): continue
        if not (0.8<w/float(max(h,1))<6.0): continue
        if (y0+y1)/2.>0.60*H: continue
        if best is None or y0<best[1]: best=(a,y0,x0,y1,x1)
    if not best: return None
    a,y0,x0,y1,x1=best
    tw=x1-x0; th=y1-y0; cx=(x0+x1)/2.
    chin=int(y1+0.55*th)
    far=(np.abs(A.astype(np.int16)-BG).max(axis=2)>30)
    band=far[:, max(0,int(cx-1.2*tw)):int(cx+1.2*tw)]
    rows=np.where(band.any(axis=1))[0]; rows=rows[rows<y0+th]
    top=int(rows.min()) if len(rows) else int(y0)
    return (int(cx-tw), top, int(cx+tw), chin)
def build(ex,ref,files,outdir='/downloads',kfix=False,over=None):
    over=over or {}
    _m=masterhead.prep()
    AM=_m['A']; mfM=(int(_m['cx']-_m['tw']/2), int(_m['chin']-0.55*_m['hl']), int(_m['cx']+_m['tw']/2), int(_m['chin']))
    sub=_m['sub'].copy(); alpha=_m['alpha'].copy(); hb=_m['hb']
    ccx=_m['ccx']; ccy=_m['ccy']
    hlM=_m['hl']; fwM=2.0*_m['tw']
    rxE=0.66*fwM; ryE=0.80*hlM
    aE=ell(sub.shape[:2],ccx,ccy,rxE,ryE)
    if False:
        # silhouette mask: only real head pixels (skin/hair), never the light halo the generator draws around it
        far=(np.abs(sub.astype(np.int16)-BG).max(axis=2)>45)
        big=ell(sub.shape[:2],ccx,ccy,0.62*fwM,0.88*hlM)
        aE=ndi.binary_fill_holes(far&big)
        chin_row=int(ccy+0.55*hlM)+3
        aE[chin_row:,:]=False   # never take shoulders/arms into the head mask
    alpha=np.clip(ndi.gaussian_filter(ndi.binary_dilation(aE,iterations=3).astype(np.float32),2.5),0,1)
    S=sub.astype(np.float32); th_,tw_=S.shape[:2]
    cells=[]; rep=[]
    for i,f in enumerate(files):
        A=load(f); mfp=over.get(i) or face_box(A) or face_norm(A) or teeth_face(A)
        if mfp is None:
            raise SystemExit('NO_FACE cell %d in %s: paste refused'%(i+1,ex))
        fw=mfp[2]-mfp[0]; fh=mfp[3]-mfp[1]; fcx=(mfp[0]+mfp[2])/2.; chin=mfp[3]
        k=masterhead.TARGET/float(hlM) if kfix else fh/float(hlM)
        if kfix:
            _s=masterhead.TARGET/float(max(fh,1))
            A=np.array(Image.fromarray(A).resize((int(round(A.shape[1]*_s)),int(round(A.shape[0]*_s))),Image.LANCZOS),dtype=np.uint8)
            mfp=tuple(int(round(v*_s)) for v in mfp)
            fw=mfp[2]-mfp[0]; fh=mfp[3]-mfp[1]; fcx=(mfp[0]+mfp[2])/2.; chin=mfp[3]
        if False:
            # scale the WHOLE cell so its own head matches the master head, then paste at k=1 (no halo, no leftover)
            A=np.array(Image.fromarray(A).resize((int(round(A.shape[1]*k)),int(round(A.shape[0]*k))),Image.LANCZOS),dtype=np.uint8)
            mfp=tuple(int(round(v*k)) for v in mfp)
            fw=mfp[2]-mfp[0]; fh=mfp[3]-mfp[1]; fcx=(mfp[0]+mfp[2])/2.; chin=mfp[3]
            k=1.0
        Cf=A.astype(np.float32)
        nw,nh=max(8,int(round(tw_*k))),max(8,int(round(th_*k)))
        Ss=np.array(Image.fromarray(np.clip(S,0,255).astype(np.uint8)).resize((nw,nh),Image.LANCZOS),dtype=np.float32)
        As=np.array(Image.fromarray((alpha*255).astype(np.uint8)).resize((nw,nh),Image.LANCZOS),dtype=np.float32)/255.
        ox=int(round(fcx-ccx*k)); oy=int(round(chin-(mfM[3]-hb[1])*k))
        x0,y0=max(0,ox),max(0,oy); x1,y1=min(Cf.shape[1],ox+nw),min(Cf.shape[0],oy+nh)
        if x1>x0 and y1>y0:
            a=As[y0-oy:y0-oy+(y1-y0), x0-ox:x0-ox+(x1-x0)][...,None]
            sp=Ss[y0-oy:y0-oy+(y1-y0), x0-ox:x0-ox+(x1-x0)]
            # never overwrite the phase with the master's plain background: keeps cables/bench/plates behind the head
            mbg=(np.abs(sp-BG).max(axis=2)<=34)[...,None].astype(np.float32)
            a=a*(1.0-mbg)
            reg=Cf[y0:y1,x0:x1]
            reg[:]=reg*(1-a)+sp*a
        out=np.clip(Cf,0,255).astype(np.uint8)
        hl=int(round(k*hlM)); sw=shoulder_run(out,mfp,hl)
        cells.append(out); rep.append({'k':round(k,4),'head_len':hl,'shoulder':sw,'ratio':round(hl/float(sw),4) if sw else None,
                                       'paste':[int(x0),int(y0),int(x1),int(y1)] if x1>x0 and y1>y0 else None})
    ms=[fg(c) for c in cells]
    def bb(m):
        ys,xs=np.where(m); return xs.min(),ys.min(),xs.max()+1,ys.max()+1
    bs=[bb(m) for m in ms]
    mw=max(b[2]-b[0] for b in bs); mh=max(b[3]-b[1] for b in bs)
    tgt=210.0 if os.environ.get('WIDE','0')=='1' else 365.0
    gs=min(505.0/mw,tgt/mh); outs=[]
    for i,(c,m,b) in enumerate(zip(cells,ms,bs)):
        nw,nh=int(round(c.shape[1]*gs)),int(round(c.shape[0]*gs))
        B=np.array(Image.fromarray(c).resize((nw,nh),Image.LANCZOS),dtype=np.uint8)
        mb=np.asarray(Image.fromarray(m.astype(np.uint8)*255).resize((nw,nh),Image.NEAREST))>128
        d=np.abs(B.astype(np.int16)-BG).max(axis=2); B[d<=14]=BG
        bx0,by0,bx1,by1=bb(mb)
        cv=np.full((CH,CW,3),BG,np.uint8)
        dx=int(round(CW/2.-(bx0+bx1)/2.)); dy=int(round(392-by1))
        # paste the whole bbox rect, not only mask pixels: disconnected parts (plates, dumbbell heads) must survive
        sy0=max(0,dy+by0); sy1=min(CH,dy+by1); sx0=max(0,dx+bx0); sx1=min(CW,dx+bx1)
        src=B[by0+(sy0-(dy+by0)):by0+(sy1-(dy+by0)), bx0+(sx0-(dx+bx0)):bx0+(sx1-(dx+bx0))]
        cv[sy0:sy1,sx0:sx1]=src; outs.append(cv)
        rep[i]['clip']=int(max(0,(by1-by0)-(sy1-sy0))+max(0,(bx1-bx0)-(sx1-sx0))); rep[i]['w']=int(bx1-bx0); rep[i]['h']=int(by1-by0)
    gap=14; bd=10
    G=np.full((CH+bd*2,CW*3+gap*2+bd*2,3),236,np.uint8)
    for i,c in enumerate(outs): G[bd:bd+CH, bd+i*(CW+gap):bd+i*(CW+gap)+CW]=c
    path=f'{outdir}/gb-{ex}-grid.png'; Image.fromarray(G).save(path)
    return {'ex':ex,'master_hl':int(hlM),'cells':rep,'grid':path}
if __name__=='__main__':
    ex=sys.argv[1]; ref=tuple(int(v) for v in sys.argv[2].split(','))
    kfix=False; over={}
    for a in sys.argv[6:]:
        if a.strip()=='k=1': kfix=True; continue
        i,b=a.split('='); over[int(i)-1]=tuple(int(v) for v in b.split(','))
    print(json.dumps(build(ex,ref,sys.argv[3:6],kfix=kfix,over=over),indent=1))
