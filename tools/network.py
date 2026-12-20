"""Extract Beijing urban rail stops and fit cubic segments from a Geofabrik PBF."""
import sys, json, osmium, math, re, heapq
import numpy as np

routes = {
    "2":1667236,"3":18420550,"4":2083779,"5":1721064,"6":4625141,"7":4623397,
    "8":1721068,"9":2674583,"10":1721076,"11":13623625,"12":18441519,"13":1667376,
    "14":4613036,"15":1350597,"16":7800400,"17":13625142,"18":20010805,"19":13625325,
    "昌平":2111424,"大兴机场":10136949,"房山":1721084,"首都机场":2062998,
    "西郊":8008876,"燕房":8469053,"亦庄":2201486,"S1":8008814,"亦庄T1":12567201,
}
def process(kind):
    return osmium.FileProcessor(sys.argv[1]).with_filter(osmium.filter.EntityFilter(kind))

relations={}
for obj in process(osmium.osm.RELATION):
    if obj.id in routes.values():
        stops=[m.ref for m in obj.members if m.type=='n' and (m.role.startswith('stop') or not m.role)]
        rail=[m.ref for m in obj.members if m.type=='w' and not m.role.startswith('platform')]
        relations[obj.id]=(stops,rail)
needed={i for a,b in relations.values() for i in b}
nodes={i for a,b in relations.values() for i in a}
ways={}
for obj in process(osmium.osm.WAY):
    if obj.id in needed:
        ways[obj.id]=[n.ref for n in obj.nodes]
        nodes.update(ways[obj.id])
points={}
names={}
for obj in process(osmium.osm.NODE):
    if obj.id in nodes:
        points[obj.id]=np.array([obj.location.lon,obj.location.lat])
        names[obj.id]=re.split('[（(]', obj.tags.get("name:zh",obj.tags.get('name','')))[0].strip()
def fit(a,b,graph):
    dist={a:0}
    prev={}
    todo=[(0,a)]
    while todo:
        cost,u=heapq.heappop(todo)
        if u==b: break
        if cost>dist[u]: continue
        for v,d in graph.get(u,[]):
            if cost+d<dist.get(v,float('inf')):
                dist[v]=cost+d
                prev[v]=u
                heapq.heappush(todo,(cost+d,v))
    if b not in prev: return None
    path=[b]
    while path[-1]!=a: path.append(prev[path[-1]])
    if len(path)<4: return None
    t=np.array([dist[i]/dist[b] for i in path])[:,None]
    x=np.array([points[i] for i in path])
    mat=np.column_stack((3*t*(1-t)**2,3*t*t*(1-t)))
    controls=np.linalg.lstsq(mat,x-(1-t)**3*points[a]-t**3*points[b],rcond=None)[0]
    return np.round(controls,6).tolist()

data={}
for key,r in routes.items():
    stops,rail=relations[r]
    graph={}
    for wid in rail:
        line=ways[wid]
        for a,b in zip(line,line[1:]):
            d=math.hypot(*((points[a]-points[b])*[.77,1]))
            graph.setdefault(a,[]).append((b,d))
            graph.setdefault(b,[]).append((a,d))
    print(key, ' '.join(names[i] or '?'+str(i) for i in stops))
    data[key]={"osm":r,"stops":[[names[i],*points[i]] for i in stops],
               "controls":[fit(a,b,graph) for a,b in zip(stops,stops[1:])]}
json.dump(data,open('plans/routes.json','w'),ensure_ascii=False,separators=(',',':'))
