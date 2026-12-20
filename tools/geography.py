"""python tools/geography.py beijing.osm.pbf chn.tif  (osmium, shapely, rasterio)"""
import json, sys, math, osmium, rasterio
from collections import defaultdict
from shapely.geometry import LineString, box
from shapely import line_merge, MultiLineString
from rasterio.windows import from_bounds

west,south,east,north = 115.82,39.41,117.05,40.38
bounds=box(west,south,east,north)
layers=defaultdict(list)
pois=[]
stations=[]
tracks={}

def in_area(x,y):
    return west<x<east and south<y<north

class Beijing(osmium.SimpleHandler):
    def node(self,n):
        x,y=n.location.lon,n.location.lat
        if not in_area(x,y): return
        t=n.tags
        if t.get("railway") in ("station","stop","halt") and t.get("name"):
            stations.append([t["name"],x,y,t.get("railway"),n.id])
        if t.get("office") or t.get("shop") or t.get("amenity") in ("bank","hospital","university","college","school","restaurant","cafe"):
            pois.append([x,y])
    def way(self,w):
        t=w.tags
        if len(w.nodes)<2: return
        h=t.get('highway','').split('_')[0]
        if h in ('motorway','trunk'): key='ring'
        elif h in ('primary','secondary'): key='major'
        elif h in ('tertiary','residential','unclassified','living'): key='street'
        elif t.get('natural')=='water' or t.get('waterway')=='riverbank': key='water'
        elif t.get('waterway') in ('canal','river','stream'): key='river'
        elif t.get('natural') in ('wood','scrub','grassland') or t.get('leisure') in ('park','garden','golf_course') or t.get('landuse') in ('forest','grass','recreation_ground','village_green'): key='park'
        elif t.get("railway")=="subway" and not t.get('service'): key='subway'
        else: return
        coords=[(n.lon,n.lat) for n in w.nodes]
        if not any(in_area(x,y) for x,y in coords): return
        if key=='subway':
            tracks[w.id]=coords
            return
        shape=LineString(coords)
        if key in ('park','water') and (not shape.is_closed or shape.length<0.004): return
        layers[key].append(shape)

    def relation(self,r):
        if r.tags.get("route")=="subway" and r.tags.get("ref") in ("1","1号线","1号线八通线","1号线八通线贯通"):
            print(r.id,r.tags.get("name"),[m.ref for m in r.members if m.type=='n'][:40])
            layers["route"+str(r.id)]=[LineString(tracks[m.ref]) for m in r.members if m.type=='w' and m.ref in tracks]

def dump(file,obj):
    with open(file,'w') as f: json.dump(obj,f,ensure_ascii=False,separators=(',',':'))

Beijing().apply_file(sys.argv[1],locations=True)
dump('/tmp/rails-stations.json',stations)
base={}
for key,lines in layers.items():
    print(key,len(lines))
    if not lines: continue
    if key not in ('water','park'):
        combined=line_merge(MultiLineString(lines))
        lines=list(combined.geoms) if combined.geom_type=='MultiLineString' else [combined]
    result=[]
    for line in lines:
        simplified=line.simplify(.000035 if key.startswith('route') else .00014)
        if simplified.length<.0006: continue
        result.append([v for x,y in simplified.coords for v in (round((x-116)*1e5),round((y-39)*1e5))])
    if key.startswith("route"): dump('/tmp/rails-'+key+'.json',result)
    else: base[key]=result
dump('public/data/beijing.json',base)
print(len(pois),"POIs")
with rasterio.open(sys.argv[2]) as pop:
    win=from_bounds(west,south,east,north,pop.transform).round_offsets().round_lengths()
    arr=pop.read(1,window=win)
    cells=[]
    for j,row in enumerate(arr):
        for i,v in enumerate(row):
            x,y=pop.xy(win.row_off+j,win.col_off+i)
            if v>0: cells.append([round(float(x),6),round(float(y),6),round(float(v))])
dump('plans/geography.json',dict(cells=cells,pois=pois))
