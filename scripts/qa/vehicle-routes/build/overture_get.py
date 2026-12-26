"""Rows of one Overture Maps type inside a box, read over HTTPS ranges.

Usage: overture_get.py <theme> <type> <out.parquet> <west,south,east,north>
"""
import concurrent.futures as cf, io, os, re, sys, time, urllib.parse, urllib.request
import pyarrow as pa, pyarrow.parquet as pq


class HttpFile(io.RawIOBase):
    def __init__(self,url,size,block=1<<20):
        self.url,self.size,self.pos,self.bytes=url,size,0,0
        self.cache={}
        self.block=block
    def readable(self): return True
    def seekable(self): return True
    def seek(self,off,whence=0):
        self.pos = off if whence==0 else self.pos+off if whence==1 else self.size+off
        return self.pos
    def tell(self): return self.pos
    def _get(self,a,b):
        for t in range(5):
            try:
                r=urllib.request.Request(self.url,headers={'Range':f'bytes={a}-{b-1}'})
                d=urllib.request.urlopen(r,timeout=120).read()
                assert len(d)==b-a,(len(d),b-a)
                self.bytes+=len(d); return d
            except Exception as e:
                err=e; time.sleep(1.5*(t+1))
        raise err
    def read(self,n=-1):
        if n is None or n<0: n=self.size-self.pos
        n=min(n,self.size-self.pos)
        if n<=0: return b''
        d=self._get(self.pos,self.pos+n); self.pos+=n; return d
    def readinto(self,b):
        d=self.read(len(b)); b[:len(d)]=d; return len(d)


BASE='https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
REL='release/2026-12-16.0/'
theme,typ,out=sys.argv[1:4]
W,S,E,N=map(float,sys.argv[4].split(','))
def ls(prefix):
    out=[];cont=''
    while True:
        u=f"{BASE}?list-type=2&prefix={prefix}&max-keys=1000"+(f"&continuation-token={urllib.parse.quote(cont)}" if cont else '')
        x=urllib.request.urlopen(u,timeout=60).read().decode()
        out+=[(k,int(s)) for k,s in re.findall(r'<Key>(.*?)</Key>.*?<Size>(\d+)</Size>',x)]
        m=re.search(r'<NextContinuationToken>(.*?)</NextContinuationToken>',x)
        if not m: return out
        cont=m.group(1)
def footer(k):
    key,size=k
    f=HttpFile(BASE+urllib.parse.quote(key),size)
    pf=pq.ParquetFile(pa.PythonFile(f,'r'))
    md=pf.metadata
    names=[md.row_group(0).column(i).path_in_schema for i in range(md.num_columns)]
    ix={n:names.index('bbox.'+n) for n in ('xmin','xmax','ymin','ymax')}
    hit=[]
    for g in range(md.num_row_groups):
        rg=md.row_group(g)
        st={n:rg.column(i).statistics for n,i in ix.items()}
        if any(s is None or not s.has_min_max for s in st.values()): hit.append(g); continue
        if st['xmin'].min<=E and st['xmax'].max>=W and st['ymin'].min<=N and st['ymax'].max>=S: hit.append(g)
    return key,size,md.num_row_groups,hit,f.bytes
t=time.time()
files=ls(f'{REL}theme={theme}/type={typ}/')
sel=[]
with cf.ThreadPoolExecutor(8) as ex:
    for r in ex.map(footer,files):
        if r[3]: sel.append(r)
print(typ,'files',len(files),'with hits',[(os.path.basename(k),h) for k,_,_,h,_ in sel],round(time.time()-t),'s',flush=True)
tabs=[]
for key,size,ng,hit,_ in sel:
    f=HttpFile(BASE+urllib.parse.quote(key),size)
    pf=pq.ParquetFile(pa.PythonFile(f,'r'),pre_buffer=True)
    for g in hit:
        tb=pf.read_row_group(g)
        b=tb.column('bbox').combine_chunks()
        import pyarrow.compute as pc
        m=pc.and_(pc.and_(pc.less_equal(pc.struct_field(b,'xmin'),E),pc.greater_equal(pc.struct_field(b,'xmax'),W)),pc.and_(pc.less_equal(pc.struct_field(b,'ymin'),N),pc.greater_equal(pc.struct_field(b,'ymax'),S)))
        tb=tb.filter(m)
        if tb.num_rows: tabs.append(tb)
        print(' ',os.path.basename(key),g,tb.num_rows,round(f.bytes/1e6),'MB',round(time.time()-t),'s',flush=True)
res=pa.concat_tables(tabs)
pq.write_table(res,out,compression='zstd')
print('rows',res.num_rows,'->',out,os.path.getsize(out)/1e6,'MB')
