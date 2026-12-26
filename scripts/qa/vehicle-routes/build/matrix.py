"""Every pair between random street points of the 15 municipalities of La Habana, with and without each rule."""
import json, random, urllib.request, numpy as np, collections, sys, time
import pyarrow.parquet as pq
from shapely import wkb, STRtree, Point
op=urllib.request.build_opener(urllib.request.ProxyHandler({}))
MUN=['Playa','Plaza de la Revolución','Centro Habana','La Habana Vieja','Regla','Habana del Este','Guanabacoa','San Miguel del Padrón','Diez de Octubre','Cerro','Marianao','La Lisa','Boyeros','Arroyo Naranjo','Cotorro']
A={r['names']['primary']:wkb.loads(r['geometry']) for r in pq.read_table('overture/division_area.parquet').to_pylist() if r['subtype']=='county' and r['class']=='land' and r['names']['primary'] in MUN}
assert len(A)==15, set(MUN)-set(A)
random.seed(89)
# residential, tertiary, secondary and primary street midpoints: where people live and go
SEG=pq.read_table('overture/segment.parquet').to_pylist()
for s in SEG: s['g']=wkb.loads(s.pop('geometry'))
S=[s for s in SEG if s['subtype']=='road' and s['class'] in('residential','tertiary','secondary','primary','living_street')]
mid=[s['g'].interpolate(0.5,normalized=True) for s in S]
by=collections.defaultdict(list)
tree=STRtree(mid)
for m,g in A.items(): by[m]=[mid[i] for i in tree.query(g,predicate='contains')]
PER=40
pts=[];lab=[]
for m in MUN:
    for p in random.sample(by[m],PER): pts.append((p.y,p.x)); lab.append(m)
N=len(pts)
def table(ex,port=5052):
    D=np.full((N,N),np.nan); T=np.full((N,N),np.nan); B=50
    for i in range(0,N,B):
        src=list(range(i,min(N,i+B)))
        for j in range(0,N,B):
            dst=list(range(j,min(N,j+B)))
            co=';'.join(f'{pts[k][1]:.6f},{pts[k][0]:.6f}' for k in src+dst)
            u=f"http://127.0.0.1:{port}/table/v1/driving/{co}?sources={';'.join(map(str,range(len(src))))}&destinations={';'.join(map(str,range(len(src),len(src)+len(dst))))}&annotations=duration,distance"+(f'&exclude={ex}' if ex else '')
            r=json.load(op.open(u,timeout=60)); assert r['code']=='Ok',r
            D[np.ix_(src,dst)]=np.array(r['distances'],dtype=float); T[np.ix_(src,dst)]=np.array(r['durations'],dtype=float)
    return D,T
t=time.time(); out={}
for k,ex in (('base','ferry'),('bay','ferry,baytunnel'),('nomoto','ferry,nomoto'),('tunnel','ferry,tunnel'),('tunmw','ferry,tunnel,motorway')):
    out[k]=table(ex); print(k,round(time.time()-t,1),'s',flush=True)
np.savez_compressed('matrix.npz',pts=np.array(pts),lab=np.array(lab),**{k+'_d':v[0] for k,v in out.items()},**{k+'_t':v[1] for k,v in out.items()})
