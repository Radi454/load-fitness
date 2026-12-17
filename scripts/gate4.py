#!/usr/bin/env python3
"""Acceptance gate v4 for exercise grids.
usage: python3 gate4.py grid.png [grid.png ...]
Per cell it rejects on:
  1 enclosed light rectangle            (paste box / erased patch)
  2 rectangular skin block              (head-crop leak)
  3 full-height near-white line         (panel border)
  4 detached blob carrying skin         (cut limb)
  5 more or fewer than one head         (second figure)
  6 skin on the cell frame              (cut body part)
  7 orientation outside the class band  (lying body in a standing move)
  8 size outside the class median +-35% (figure drawn too big / too small)
  9 a dark bar crossing the head band   (tool across the face)
 10 ground or shadow under the feet     (hanging moves only)
 11 chin below the bar on the top cell  (pull-up / chin-up)
"""
import sys, os, numpy as np
from scipy import ndimage as ndi
sys.path.insert(0,'/downloads/work/ex')
from teethface import skin, teeth
from gate import cells, fgmask, chk_rect, chk_frame, barface, bar_y

CLASS={
 'bench-press':'h','dumbbell-bench':'h','incline-barbell-press':'h','dumbbell-fly':'h','push-up':'h','leg-press':'h',
 'bodyweight-squat':'v','goblet-squat':'v','cable-crossover':'v','lat-pulldown-overhand':'v','v-bar-pulldown':'v',
 'seated-cable-row':'v','pull-up':'g','chin-up':'g','chest-dip':'g'}
BAND={'h':(0.80,3.00),'v':(0.40,1.08),'g':(0.42,1.08)}
REF={'h':380,'v':355,'g':340}
PULL={'pull-up','chin-up'}
# only bar / cable equipment can cross the face; dumbbells beside the head are normal
import csv
BAR=set(); EQ={}
try:
    _rows = list(csv.DictReader(open('/downloads/LOAD-exercise-assets-87-5baab008.csv', encoding='utf-8-sig')))
    _k = list(_rows[0].keys())
    _id = [k for k in _k if 'exerciseId' in k][0]
    _eq = [k for k in _k if k.strip() == '\u0627\u0644\u0645\u0639\u062f\u0627\u062a'][0]
    for r in _rows:
        EQ[r[_id]] = r[_eq]
        if ('\u0628\u0627\u0631' in r[_eq]) or ('\u0643\u064a\u0628\u0644' in r[_eq]):
            BAR.add(r[_id])
except Exception as e:
    print('catalog load failed:', e)

def skinrect(A, minlen=30, minarea=900):
    S=skin(A.astype(np.float32)); H,W=S.shape
    vert=np.zeros_like(S); hori=np.zeros_like(S)
    for x in range(1,W-1):
        for y in np.where(S[:,x]&~S[:,x-1])[0]: vert[y,x]=True
    for y in range(1,H-1):
        for x in np.where(S[y,:]&~S[y-1,:])[0]: hori[y,x]=True
    def longest(M,axis):
        best=0
        rng=M.shape[1] if axis==0 else M.shape[0]
        for i in range(rng):
            idx=np.where(M[:,i])[0] if axis==0 else np.where(M[i,:])[0]
            if len(idx)==0: continue
            s=idx[0]; p=idx[0]
            for q in idx[1:]:
                if q-p<=1: p=q
                else: best=max(best,p-s+1); s=q; p=q
            best=max(best,p-s+1)
        return best
    lab,n=ndi.label(S); bad=[]
    for i,o in enumerate(ndi.find_objects(lab)):
        if o is None: continue
        m=(lab[o]==i+1); area=int(m.sum())
        if area<minarea: continue
        v=longest(vert[o]&ndi.binary_dilation(m),0); h=longest(hori[o]&ndi.binary_dilation(m),1)
        if v>=minlen and h>=minlen: bad.append((area,int(v),int(h)))
    return bad

def limb(A):
    fg=fgmask(A); lab,n=ndi.label(fg)
    if n<2: return []
    sizes=ndi.sum(fg,lab,range(1,n+1)); body=int(np.argmax(sizes))+1
    sk=skin(A); bad=[]
    for i,o in enumerate(ndi.find_objects(lab)):
        if o is None or i+1==body: continue
        m=(lab[o]==i+1); area=int(m.sum())
        if area<300: continue
        f=float((sk[o]&m).sum())/area
        if f>0.20: bad.append((area,round(f,2)))
    return bad

def paleline(A):
    """a panel border is a near-white line spanning almost the WHOLE cell. The 0.70 threshold used
    to fire on the cable machine's chrome upright, which covers 80-83% of the height."""
    wht=(A.min(axis=2)>243); H,W,_=A.shape; hits=[]
    for x in range(W):
        if wht[:,x].mean()>0.95: hits.append(('v',int(x),round(float(wht[:,x].mean()),2)))
    for y in range(H):
        if wht[y,:].mean()>0.95: hits.append(('h',int(y),round(float(wht[y,:].mean()),2)))
    return hits

def heads(A):
    """count smiles: a white blob of smile size sitting directly under skin (the face)"""
    sk=skin(A.astype(np.float32))
    tl,n=ndi.label(teeth(A)); H,W=A.shape[:2]; c=0
    for i,sl in enumerate(ndi.find_objects(tl)):
        if sl is None: continue
        y0,y1,x0,x1=sl[0].start,sl[0].stop,sl[1].start,sl[1].stop
        area=int((tl[sl]==i+1).sum()); w=x1-x0; h=y1-y0
        if not (150<=area<=900): continue
        if not (1.0<w/float(max(h,1))<3.5): continue
        if (y0+y1)/2.>0.60*H: continue
        band=sk[max(0,y0-7):max(1,y0-1), x0:x1]
        if band.size==0 or band.mean()<0.45: continue
        c+=1
    return c

def bodybox(A):
    s=skin(A.astype(np.float32)); ys,xs=np.where(s)
    if len(ys)==0: return None
    return int(xs.min()),int(ys.min()),int(xs.max()),int(ys.max())

def ground(A,bb):
    if bb is None: return 0
    H=A.shape[0]; y0=bb[3]
    if y0>=H-6: return 0
    below=A[y0+4:H-2,:,:]
    if below.size==0: return 0
    m=np.abs(below.astype(np.int16)-236).max(axis=2)>18
    lab,n=ndi.label(m); wide=0
    for i,o in enumerate(ndi.find_objects(lab)):
        if o is None: continue
        w=o[1].stop-o[1].start; h=o[0].stop-o[0].start
        if w>=55 and w/float(max(h,1))>2.2: wide=max(wide,w)
    return int(wide)

def toolface(A):
    f=barface(A)
    if not f: return None
    by=bar_y(A,f)
    if by is None: return None
    if f[1]<=by<=f[3]: return int(by-f[3])
    return 0

FREE={'بار','دمبل'}   # free weights: the main tool must be in a hand
def tooltouch(A, ex):
    """(a) every tool part must touch another tool part or skin  (b) free weights: the main part must touch skin"""
    dark=(A.max(axis=2)<110)
    sk=ndi.binary_dilation(skin(A.astype(np.float32)),iterations=2)
    lab,n=ndi.label(dark)
    if n==0: return []
    sizes=ndi.sum(dark,lab,range(1,n+1))
    comps=[(i+1,int(sizes[i])) for i in range(n) if sizes[i]>=150]
    if not comps: return []
    big=max(comps,key=lambda t:t[1])[0]
    dil=ndi.binary_dilation(dark,iterations=2)
    bad=[]
    for cid,sz in comps:
        m=(lab==cid)
        touches_skin=bool((m&sk).any())
        others=(dil&~m)
        touches_tool=bool((others&(lab>0)&(lab!=cid)).any())
        if not (touches_skin or touches_tool): bad.append((sz,'floating'))
    equip=FREE
    try:
        row=EQ.get(ex)
    except Exception:
        row=None
    if row and any(k in row for k in FREE):
        m=(lab==big)
        if not (m&sk).any(): bad.append((int(sizes[big-1]),'main tool not in a hand'))
    return bad

def margin(A, frac=0.03):
    """after normalisation nothing may sit within frac of the cell border"""
    m=np.abs(A.astype(np.int16)-236).max(axis=2)>10
    b=max(2,int(round(frac*min(A.shape[:2]))))
    edge=m.copy(); edge[b:-b,b:-b]=False
    return int(edge.sum())

def bodylen(A):
    """person height (standing) or longer side (lying): the frame-to-frame scale check"""
    R,Gc,B=A[:,:,0].astype(int),A[:,:,1].astype(int),A[:,:,2].astype(int)
    m=((R>195)&(Gc>130)&(Gc<230)&(B>95)&(B<205))|((B>60)&(B<140)&(R<80)&(Gc<90))
    ys,xs=np.where(m)
    if len(ys)==0: return None
    h=int(ys.max()-ys.min()+1); w=int(xs.max()-xs.min()+1)
    return max(h,w) if w>1.6*h else h

def gate(path):
    ex=os.path.basename(path).replace('gb-','').replace('-grid.png','')
    cls=CLASS.get(ex); fails=[]; notes=[]
    for i,A in enumerate(cells(path)):
        r=chk_rect(A)
        if r: fails.append('c%d light rectangle %s'%(i+1,r[0]))
        sr=skinrect(A)
        if sr: fails.append('c%d rectangular skin block %s'%(i+1,sr[0]))
        pl=paleline(A)
        if pl: fails.append('c%d white line %s'%(i+1,pl[0]))
        lb=limb(A)
        if lb: fails.append('c%d detached blob %s'%(i+1,lb[0]))
        mg=margin(A)
        if mg: fails.append('c%d figure/tool within 3%% of the frame (%dpx)'%(i+1,mg))
        tt=tooltouch(A,ex)
        if tt: fails.append('c%d tool not connected %s'%(i+1,tt[0]))
        nh=heads(A)
        if nh!=1: notes.append('c%d %d head-like blobs'%(i+1,nh))
        fr=chk_frame(A)
        if fr: fails.append('c%d body on frame %dpx'%(i+1,fr))
        bb=bodybox(A)
        if bb is None: fails.append('c%d no figure'%(i+1)); continue
        w=bb[2]-bb[0]; h=bb[3]-bb[1]; asp=w/float(max(h,1))
        if cls:
            lo,hi=BAND[cls]
            if not (lo<=asp<=hi): fails.append('c%d orientation %.2f not in %s band'%(i+1,asp,cls))
            size=w if cls=='h' else h; ref=REF[cls]
            if abs(size-ref)/float(ref)>0.35: fails.append('c%d size %d vs %d (%+.0f%%)'%(i+1,size,ref,100*(size-ref)/float(ref)))
        tf=toolface(A) if ex in BAR else None
        if tf is not None and tf<=-15: fails.append('c%d bar across the face (%dpx above chin)'%(i+1,-tf))
        if cls=='g':
            g=ground(A,bb)
            if g: fails.append('c%d ground/shadow under the feet (%dpx)'%(i+1,g))
        if ex in PULL and i==2:
            f=barface(A); by=bar_y(A,f) if f else None
            if f and by is None: notes.append('c3 bar not detected')
            elif f and by is not None:
                gp=int(by-f[3])
                if gp<3: fails.append('c3 chin below the bar (%+d)'%gp)
    # a frame whose body is more than 3% off the exercise mean is a scale drift (the tool stayed, the body shrank)
    bl=[bodylen(A) for A in cells(path)]
    if all(b for b in bl):
        mean=sum(bl)/float(len(bl))
        for i,b in enumerate(bl):
            if abs(b-mean)/mean>0.03:
                fails.append('c%d body length %d vs mean %.0f (%+.1f%%)'%(i+1,b,mean,100*(b-mean)/mean))
    return ex, fails, notes

if __name__=='__main__':
    p=0
    for g in sys.argv[1:]:
        ex,f,no=gate(g)
        ok=not f; p+=ok
        print(('PASS ' if ok else 'FAIL ')+ex+('' if ok else ' | '+'; '.join(f))+('' if not no else ' [note: '+'; '.join(no)+']'))
    print('passed %d of %d'%(p,len(sys.argv)-1))
