import sys, numpy as np
from PIL import Image
def clean(im):
    """paint out a thin full-height near-white line the model drew inside a panel"""
    import numpy as np
    from PIL import Image as I2
    A=np.array(im).astype(np.int16); H,W,_=A.shape
    wht=(A.min(axis=2)>243)
    kill=np.zeros((H,W),bool)
    for x in range(W):
        if wht[:,x].mean()>0.70: kill[:,x]=True
    for y in range(H):
        if wht[y,:].mean()>0.70: kill[y,:]=True
    if kill.any(): A[kill]=236
    return I2.fromarray(A.astype(np.uint8))

def split(path, out_prefix, tol=10):
    A=np.array(Image.open(path).convert('RGB')).astype(np.int16)
    empty=np.abs(A-236).max(axis=2).max(axis=0)<=tol     # per column: is the whole column background
    W=A.shape[1]; cols=np.where(~empty)[0]
    if len(cols)==0: return None
    groups=[]; s=cols[0]; p=cols[0]
    for x in cols[1:]:
        if x-p<=int(0.02*W): p=x
        else: groups.append((s,p)); s=x; p=x
    groups.append((s,p))
    groups=[g for g in groups if g[1]-g[0]>W*0.12]
    if len(groups)!=3:
        ink=empty.astype(int)                       # 1 where the column is background
        def best(lo,hi):
            seg=ink[lo:hi]
            return lo+int(np.argmax(seg)) if len(seg) else lo
        c1=best(int(0.24*W),int(0.42*W)); c2=best(int(0.58*W),int(0.78*W))
        groups=[(0,c1),(c1,c2),(c2,W-1)]
    im=Image.open(path).convert('RGB')
    paths=[]
    for i,(a,b) in enumerate(groups):
        pad=2; trim=26
        c=clean(im.crop((max(0,a-pad+trim),0,min(W,b+pad-trim),im.height))); pth='%s-%d.png'%(out_prefix,i+1); c.save(pth); paths.append(pth)
    return groups, paths
if __name__=='__main__':
    print(split(sys.argv[1], sys.argv[2]))
