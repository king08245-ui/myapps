// 지역별로 묶은 지도를 필요할 때만 읽는다. 서버 없이 file://로 연 경우에도 같은 자료를 쓴다.
window.MatjipAtlas = (() => {
  'use strict';
  const data = {zones:[[],[],[]], details:{areas:[],water:[]}, metro:[], curves:{}, index:[]};
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const code = new Int16Array(128);
  for(let i=0;i<64;i++) code[alphabet.charCodeAt(i)] = i;
  // 경도, 위도는 0.00001도 단위의 차분 좌표. 첫 수는 링 수, 각 링은 점 수로 시작한다.
  function stream(src) {
    let i = 0;
    function uint() {
      let value = 0, bits = 0, n;
      do {
        if(i>=src.length || bits>30) throw Error('지도 좌표 오류');
        n = code[src.charCodeAt(i++)]; value |= (n & 31) << bits; bits += 5;
      } while(n >= 32);
      return value;
    }
    const signed = () => {const n=uint(); return (n>>>1)^-(n&1);};
    function geometry(x,y) {
      const rings = [], box = [Infinity,Infinity,-Infinity,-Infinity];
      for(let j=uint();j>0;j--) {
        const path=new Int32Array(uint()*2);
        for(let t=0;t<path.length;t+=2) {
          path[t]=x+=signed();path[t+1]=y+=signed();
          if(x<box[0])box[0]=x;if(y<box[1])box[1]=y;if(x>box[2])box[2]=x;if(y>box[3])box[3]=y;
        }
        rings.push(path);
      }
      return {rings,box};
    }
    return {uint, geometry, more:()=>i<src.length};
  }
  function simple(points) {
    const p=Int32Array.from(points.flat(),n=>Math.round(n*1e5));
    const b=[Infinity,Infinity,-Infinity,-Infinity];
    for(let i=0;i<p.length;i+=2){
      b[0]=Math.min(b[0],p[i]);b[1]=Math.min(b[1],p[i+1]);b[2]=Math.max(b[2],p[i]);b[3]=Math.max(b[3],p[i+1]);
    }
    return {rings:[p],box:b};
  }
  const raw=new Map(), busy=new Map(), retry=new Map(), decoded=new Map();
  data.add=(name,cells)=>{raw.set(name,cells);retry.delete(name);};
  const request=name=>{
    if(busy.has(name))return busy.get(name);
    const task=new Promise(resolve=>{
      const s=document.createElement('script');
      s.src='maps/'+name+'.js';
      s.onload=s.onerror=()=>{
        s.remove();busy.delete(name);
        if(!raw.has(name))retry.set(name,Date.now()+12000);
        resolve();
      };
      document.head.append(s);
    });
    busy.set(name,task);
    return task;
  };
  function features(name,idx,kind) {
    const key=name+'/'+idx+'/'+kind;
    if(decoded.has(key)){
      const hit=decoded.get(key);decoded.delete(key);decoded.set(key,hit);return hit;
    }
    const [,origin,names,groups]=raw.get(name)[idx];
    if(!groups[kind])return [];
    const r=stream(groups[kind]), out=[];
    while(r.more()){
      const label=names[r.uint()], feature=r.geometry(...origin);
      feature.n=label;out.push(feature);
    }
    decoded.set(key,out);
    return out;
  }
  const overlap=(a,b)=>a[0]<=b[2] && a[2]>=b[0] && a[1]<=b[3] && a[3]>=b[1];
  const limits=[0,62,46,32,21,10,5.7,2.7,62,50,6.7,62,25];
  function readTiles(box,mpp,redraw) {
    const list=limits.map(()=>[]), pending=new Set();
    let failed=false;
    if(mpp<=62) for(const [name,level,cells] of data.index) {
      if((level===1 && mpp>21)||(level===2 && mpp>6.7))continue;
      for(let i=0;i<cells.length;i++){
        if(!overlap(box,cells[i]))continue;
        if(!raw.has(name)){
          if(retry.get(name)>Date.now())failed=true;
          else pending.add(name);
          break;
        }
        const groups=raw.get(name)[i][3];
        for(const kind of Object.keys(groups))if(mpp<=limits[kind]){
          for(const f of features(name,i,kind))if(overlap(f.box,box))list[kind].push(f);
        }
      }
    }
    for(const name of pending)request(name).then(redraw);
    while(decoded.size>220)decoded.delete(decoded.keys().next().value);
    return {list,failed,pending:pending.size};
  }
  const contains=(rings,x,y)=>{
    let inside=false;
    for(const p of rings)for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){
      if((p[i+1]>y)!==(p[j+1]>y) && x<(p[j]-p[i])*(y-p[i+1])/(p[j+1]-p[i+1])+p[i])inside=!inside;
    }
    return inside;
  };
  let prepared;
  function prepare(){
    if(prepared)return prepared;
    const stops=new Map(), rail=[], zones=data.zones.map(rows=>rows.map(([n,gu,city,c,box,enc])=>({n,gu,city,c,box,enc})));
    const getStop=(l,[n,lat,lng])=>{
      const id=l.city+'|'+n;
      if(!stops.has(id))stops.set(id,{n,lat,lng,lines:[],id});
      const q=stops.get(id);
      if(!q.lines.includes(l))q.lines.push(l);
      return q;
    };
    const common=new Map();
    for(const l of data.metro)for(const path of l.paths){
      const points=path.map(s=>getStop(l,s));
      for(let j=1;j<points.length;j++){
        const a=points[j-1], b=points[j], key=[a.id,b.id].sort().join('/');
        const mid=data.curves[[l.id,a.n,b.n].join('|')] || data.curves[[l.id,b.n,a.n].join('|')]?.slice().reverse() || [];
        const f=simple([[a.lng,a.lat],...mid,[b.lng,b.lat]]);
        f.line=l; f.dir=a.id<b.id?1:-1;
        if(!common.has(key))common.set(key,[]);
        common.get(key).push(f);
        rail.push(f);
      }
    }
    for(const group of common.values())group.forEach((f,i)=>f.lane=(i-(group.length-1)/2)*f.dir);
    const areas=data.details.areas.map(a=>({...a,...simple(a.p)}));
    const water=data.details.water.map(a=>({...a,...simple(a.p)}));
    return prepared={zones,stops:[...stops.values()],rail,areas,water};
  }
  const zoneGeom=z=>z.rings || (z.rings=stream(z.enc).geometry(0,0).rings);
  data.lookup=()=>{
    const {zones,stops}=prepare(), items=[];
    for(const q of stops)items.push([q.n.endsWith('역')?q.n:q.n+'역',q.lat,q.lng,'station',q.lines[0].city]);
    for(const q of zones[2])items.push([q.n,q.c[1],q.c[0],'area',q.gu]);
    return items;
  };
  data.core=prepare;data.readTiles=readTiles;data.overlap=overlap;data.contains=contains;data.zoneGeom=zoneGeom;
  return data;
})();
