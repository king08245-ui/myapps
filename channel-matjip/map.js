'use strict';
// 같은 투영과 척도를 사용해 지도, 노선, 가게를 겹친다. m은 화면 1px에 해당하는 지상 거리(m).
MatjipAtlas.mount = function({el,root,pts,focus,origin,search,selected,choose,seen,color,slip,area,noOrigin}) {
  const A=MatjipAtlas, {zones,stops,rail,areas,water}=A.core();
  const ns='http://www.w3.org/2000/svg';
  function node(tag,attrs={},str){
    const out=document.createElementNS(ns,tag);
    for(const k in attrs)out.setAttribute(k,attrs[k]);
    if(str!=null)out.textContent=str;
    return out;
  }
  const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
  const key='cfn.mapLayers';
  let opt={zones:true,metro:true,rings:false,shops:true};
  try {opt={...opt,...JSON.parse(localStorage.getItem(key)||'{}')};}catch{}
  let W,H,lng=126.98,lat=37.565,m=5,raf=0,alive=true,highlight='',station=null,signature='',frame=null;
  const ctrl=new AbortController(), on=(target,event,fn,options={})=>target.addEventListener(event,fn,{...options,signal:ctrl.signal});
  const button=(txt,title,fn,cls='')=>el('button',{type:'button',class:cls,title,'aria-label':title,onclick:fn},txt);
  const bar=el('div',{class:'bar',role:'group','aria-label':'지도 표시 설정'});
  for(const [id,label] of [['zones','구·동 경계'],['metro','지하철'],['shops','가게'],['rings','반경']]){
    const b=button(label,label,()=>{
      opt[id]=!opt[id];b.setAttribute('aria-pressed',opt[id]);
      try{localStorage.setItem(key,JSON.stringify(opt));}catch{}
      if(id==='shops'&&!opt.shops){selected=null;choose(null);cards.replaceChildren();}
      if(id==='metro'){highlight='';station=null;info();}
      draw();
    },'choice');
    b.setAttribute('aria-pressed',opt[id]);bar.append(b);
    if(id==='rings'&&!focus)b.hidden=true;
  }
  const expand=button('','크게 보기',()=>full(!root.classList.contains('expanded')),'expand');
  function full(value){
    root.classList.toggle('expanded',value);document.body.classList.toggle('mapopen',value);
    expand.setAttribute('aria-label',value?'크게 보기 닫기':'크게 보기');
    expand.title=expand.getAttribute('aria-label');
    expand.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(value?'M5 5l14 14M5 19 19 5':'M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5')+'"/></svg><span>'+(value?'닫기':'크게 보기')+'</span>';
    if(frame)resize();
  }
  full(false);bar.append(expand);
  const canvas=el('canvas',{'aria-hidden':'true'}), ctx=canvas.getContext('2d',{alpha:false});
  const svg=node('svg',{class:'overlay',tabindex:0,role:'group','aria-label':'검색 결과 지도. 방향키로 이동하고 더하기와 빼기로 확대하거나 축소할 수 있어요.'});
  const loc=el('div',{class:'where'}),scale=el('div',{class:'scale'}),notice=el('div',{class:'notice',role:'status',hidden:''});
  const compass=el('div',{class:'compass','aria-label':'위쪽이 북쪽'},'N');
  compass.innerHTML+=' <svg width="19" height="22" viewBox="0 0 20 24" aria-hidden="true"><path d="M10 1L2 22L10 17L18 22Z" fill="#bf3a28" stroke="#fff" stroke-width="2"/><path d="M10 3V16L16 20Z" fill="#742d33"/></svg>';
  const ctl=el('div',{class:'mapctl'},
    button('＋','확대',()=>zoom(.65),'zoom'),button('−','축소',()=>zoom(1/.65),'zoom'),
    button('주변','처음 위치로',home),button('전체','검색 결과 전체 보기',()=>fit(pts)));
  const link=(s,href)=>el('a',{href,target:'_blank',rel:'noopener'},s);
  const credit=el('div',{class:'credit'},link('© OpenStreetMap contributors','https://www.openstreetmap.org/copyright'),' · ',link('지도 출처','map-sources.html'));
  const viewport=el('div',{class:'mapwrap'},canvas,svg,loc,scale,compass,notice,ctl,credit);
  const lines=el('div',{class:'lines',role:'group','aria-label':'화면에 보이는 지하철 노선'});
  const stopInfo=el('div',{class:'stop-info',hidden:''});
  const cards=el('div',{class:'cards'});
  root.append(bar,viewport,lines,stopInfo,cards);
  const meters=111195, lonScale=()=>meters*Math.cos(lat*Math.PI/180);
  const point=(x,y)=>[lng+(x-W/2)*m/lonScale(),lat-(y-H/2)*m/meters];
  const fitPoints=arr=>arr.map(q=>[q.lng,q.lat]);
  function framePoints(coords,minSize=1100){
    if(!coords.length)coords=[[126.97,37.55]];
    const xs=coords.map(p=>p[0]),ys=coords.map(p=>p[1]);
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.max(...ys),b=Math.min(...ys);
    lng=(l+r)/2;lat=(t+b)/2;
    m=clamp(Math.max((r-l)*lonScale()/Math.max(W-105,100),(t-b)*meters/Math.max(H-105,100),minSize/Math.min(W,H)),.35,3800);
    draw();
  }
  function fit(group){framePoints(fitPoints(group),group===pts?1200:80);}
  function home(){
    if(area){
      const z=zones[1].find(q=>q.city==='서울특별시'&&q.n===area);
      if(z){const [a,b,c,d]=z.box;framePoints([[a/1e5,b/1e5],[c/1e5,d/1e5]]);return;}
    }
    if(!focus || noOrigin){fit(pts);return;}
    const local=pts.filter(p=>p.p.km<=8);
    if(!local.length && pts.length){fit(pts);return;}
    if(search?.kind==='city'){framePoints([[focus.lng,focus.lat],...fitPoints(pts.filter(p=>p.p.km<=20))],5000);return;}
    lat=focus.lat;lng=focus.lng;
    const nearest=local.length?Math.min(...local.map(q=>q.p.km))*1000:0;
    const span=Math.max(search?2000:clamp(Math.min(W,H)*6.35,2020,3000),nearest*2.55);
    m=clamp(span/Math.min(W,H),.35,3800); draw();
  }
  const schedule=()=>{if(alive&&!raf)raf=requestAnimationFrame(()=>{raf=0;draw();});};
  function resize(){
    W=viewport.clientWidth;H=viewport.clientHeight;if(!W||!H)return;
    const dpr=Math.min(devicePixelRatio||1,2.5);
    canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
    ctx.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);svg.setAttribute('viewBox',[0,0,W,H].join(' '));
    if(frame)draw();
  }
  function zoom(f,x=W/2,y=H/2){
    const [a,b]=point(x,y);m=clamp(m*f,.35,3800);
    lat=b+(y-H/2)*m/meters;lng=a-(x-W/2)*m/lonScale();schedule();
  }
  function info(){
    stopInfo.hidden=!station;
    if(!station)return;
    stopInfo.replaceChildren(el('b',{},stationName(station)),...station.lines.map(l=>el('span',{style:'--route:'+l.color},l.name)),button('닫기','역 정보 닫기',()=>{station=null;info();draw();}));
  }
  const stationName=q=>q.n.endsWith('역')||q.n.includes('(')?q.n:q.n+'역';
  function lineBar(visible){
    const shown=A.metro.filter(l=>visible.has(l.id)||l.id===highlight);
    const sign=[opt.metro,highlight,...shown.map(l=>l.id)].join('.');
    if(sign===signature)return;
    signature=sign;lines.replaceChildren();lines.hidden=!opt.metro||!shown.length;
    if(lines.hidden)return;
    const reset=button('전체 노선','전체 노선',()=>{highlight='';draw();});
    reset.setAttribute('aria-pressed',!highlight);lines.append(reset);
    for(const l of shown){
      const b=button('',l.name+' 강조',()=>{highlight=highlight===l.id?'':l.id;draw();});
      b.setAttribute('aria-pressed',highlight===l.id);
      b.append(el('i',{style:'--route:'+l.color}),l.name);lines.append(b);
    }
    if(highlight){
      const b=lines.querySelector('[aria-pressed=true]');
      if(b)lines.scrollLeft=Math.max(0,b.offsetLeft-lines.clientWidth/2+b.clientWidth/2);
    }
  }
  // 화면보다 넓은 구간은 끝점이 모두 화면 밖이어도 잘라서 표시한다.
  function clip(x,y,u,v){
    let lo=0,hi=1;
    const dx=u-x,dy=v-y;
    for(const [p,q] of [[-dx,x],[dx,W-x],[-dy,y],[dy,H-y]]){
      if(!p){if(q<0)return null;continue;}
      if(p>0)hi=Math.min(hi,q/p);else lo=Math.max(lo,q/p);
      if(lo>hi)return null;
    }
    return [x+lo*dx,y+lo*dy,x+hi*dx,y+hi*dy];
  }
  const featureStyle={
    palace:['#d5e7bd','#879e6c','#385f35'],park:['#c7e5c0','#91bc8a','#326445'],
    building:['#e0b492','#a16b4c','#864424'],square:['#f9dcaf','#c69756','#8c5319'],market:['#f5cbd4','#bd7d8d','#943f57']
  };
  let hadPending=false;
  function draw(){
    if(!alive||!root.isConnected||!W||!H)return;
    lng=clamp(lng,123.7,132.3);lat=clamp(lat,32.4,39.2);
    const sx=lonScale()/m/1e5, sy=meters/m/1e5, cx=lng*1e5,cy=lat*1e5;
    const X=x=>(x-cx)*sx+W/2, Y=y=>(cy-y)*sy+H/2;
    const px=x=>X(x*1e5), py=y=>Y(y*1e5);
    const box=[cx-W/2/sx,cy-H/2/sy,cx+W/2/sx,cy+H/2/sy];
    const visible=f=>A.overlap(f.box,box), inside=(x,y,pad=0)=>x>=-pad&&x<=W+pad&&y>=-pad&&y<=H+pad;
    frame={px,py,box};
    const {list:tile,failed,pending}=A.readTiles(box,m,schedule);
    notice.hidden=!failed&&!pending;
    notice.textContent=failed?'상세 지도를 읽지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.':pending?'도로와 건물 불러오는 중…':'';
    if(failed&&!hadPending)setTimeout(schedule,12500);
    hadPending=failed;
    viewport.dataset.ready=failed?'partial':pending?'loading':'ready';
    viewport.dataset.scale=m.toFixed(2);
    const labels=[],blocked=[],paint=document.createDocumentFragment(),marker=document.createDocumentFragment(),top=document.createDocumentFragment();
    const lock=(x,y,w,h)=>blocked.push([x,y,w/2,h/2]);
    const hit=(x,y,w,h)=>blocked.some(b=>Math.abs(b[0]-x)<b[2]+w/2&&Math.abs(b[1]-y)<b[3]+h/2);
    const centerDist=(x,y)=>Math.hypot(x-W/2,y-H/2);
    const queue=(n,x,y,order,cls,ink,size,weight=600,place='center',angle=0)=>{
      if(!n||!inside(x,y,30)||n.length>30)return;
      labels.push({n,x,y,order,cls,ink,size,weight,place,angle,cost:centerDist(x,y)});
    };
    function text(parent,n,x,y,cls,ink,size,weight,stroke='white',sw=3,angle=0){
      const t=node('text',{x,y,class:cls,fill:ink,'font-size':size,'font-weight':weight,stroke,'stroke-width':sw},n);
      if(angle)t.setAttribute('transform','rotate('+angle+' '+x+' '+y+')');
      parent.append(t);return t;
    }
    function trace(rings,closed=false,offset=0){
      for(const p of rings){
        if(p.length<4)continue;
        for(let i=0;i<p.length;i+=2){
          let x=X(p[i]), y=Y(p[i+1]);
          if(offset&&i>0&&i<p.length-2){
            const dx=X(p[i+2])-X(p[i-2]),dy=Y(p[i+3])-Y(p[i-1]),len=Math.hypot(dx,dy)||1;
            x-=dy*offset/len;y+=dx*offset/len;
          }
          if(!i)ctx.moveTo(x,y);else ctx.lineTo(x,y);
        }
        if(closed)ctx.closePath();
      }
    }
    function stroke(ink,width,dash=[]){
      ctx.strokeStyle=ink;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.stroke();if(dash.length)ctx.setLineDash([]);
    }
    function polygon(f,fill,border,width=1){
      ctx.beginPath();trace(f.rings,true);
      if(fill){ctx.fillStyle=fill;ctx.fill('evenodd');}
      if(border)stroke(border,width);
    }
    function batch(items){ctx.beginPath();for(const f of items)trace(f.rings);}
    const admin=zones.map((rows,i)=>i===2&&m>55?[]:rows.filter(visible));
    for(const group of admin)for(const z of group)A.zoneGeom(z);
    const centerOf=group=>group.find(z=>A.contains(z.rings,cx,cy));
    const here=centerOf(admin[2]),county=centerOf(admin[1]),province=centerOf(admin[0]);
    const main=here?.gu||county?.n||province?.n||'대한민국';
    loc.replaceChildren(el('small',{},m>140?'전국':main),m>140?'대한민국':here?.n||'');
    lock(Math.min(loc.offsetWidth,210)/2+10,25,Math.min(loc.offsetWidth,210)+8,38);
    lock(W-22,26,38,52);lock(W-30,H-121,56,200);lock(W-106,H-9,212,20);lock(52,H-36,106,25);
    const target=77*m,base=10**Math.floor(Math.log10(target)),distance=[5,2,1].find(v=>v*base<=target)*base;
    scale.style.width=distance/m+'px';scale.textContent=distance<1000?distance+' m':distance/1000+' km';
    ctx.globalAlpha=1;ctx.lineJoin='round';ctx.lineCap='round';
    ctx.fillStyle='#b9dfe9';ctx.fillRect(0,0,W,H);
    if(m>62)for(const z of admin[0])polygon(z,'#f0eee4','#b4b9b9',1);
    else for(const z of admin[1])polygon(z,'#f2f0e9','#f2f0e9',1.1);
    // 지면, 녹지, 강, 건물, 골목, 간선도로 순서로 그린다.
    for(const f of tile[9]){
      polygon(f,'#d4e9cc',m<4?'#bdd9b7':null,.65);
      if(m<11&&f.n && (f.box[2]-f.box[0])*sx>42)queue(f.n,X((f.box[0]+f.box[2])/2),Y((f.box[1]+f.box[3])/2),13,'parklabel','#40744b',11);
    }
    for(const f of tile[8])polygon(f,'#93cfec','#74badf',.6);
    for(const k of [11,12]){
      batch(tile[k]);stroke(k===11?'#93cfec':'#83caed',k===11?clamp(19/m,1.9,22):clamp(5/m,1.4,11));
    }
    const landmarks=areas.filter(f=>visible(f)&&m<=[0,30,14,6.5][f.rank]);
    for(const f of landmarks.filter(f=>f.kind!=='building'&&f.kind!=='market'))polygon(f,...featureStyle[f.kind].slice(0,2),1.2);
    if(tile[10].length){
      ctx.beginPath();
      for(const f of tile[10]){
        if((f.box[2]-f.box[0])*sx<1.4&&(f.box[3]-f.box[1])*sy<1.4)continue;
        trace(f.rings,true);
        if(m<2.3&&f.n)queue(f.n,X((f.box[0]+f.box[2])/2),Y((f.box[1]+f.box[3])/2),17,'building-label','#586675',10.5);
      }
      ctx.fillStyle=m<3?'#d6dbe0':'#e0e1df';ctx.fill();stroke(m<3?'#b0bbc3':'#c4c9c8',m<2?.9:.52);
    }
    for(const f of landmarks){
      const [fill,line,ink]=featureStyle[f.kind];
      const x=px(f.c[0]),y=py(f.c[1]);
      if(f.kind==='building'||f.kind==='market')polygon(f,fill,line,f.rank===1?1.65:1);
      const important=f.n==='광화문'||f.n==='서울시청'||f.n==='경복궁';
      if(f.p.length===1||important&&Math.abs(f.box[2]-f.box[0])*sx<12){
        ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fillStyle=line;ctx.fill();stroke('#fff',1.2);
      }
      queue(f.n,x,y,important?1:f.rank===1?3:f.rank===2?8:12,'landmark',ink,important?13:f.rank===1?12:11,700,f.p.length===1||f.kind==='building'?'around':'center');
    }
    const linearLabels=new Map();
    function namedLine(f,rank,type,ink,fs=11,allowSlope=true){
      if(!f.n||f.n.length>18)return;
      for(const p of f.rings){
        let longest=0,seg,d=0;
        for(let i=2;i<p.length;i+=2) {
          const edge=clip(X(p[i-2]),Y(p[i-1]),X(p[i]),Y(p[i+1]));
          if(!edge)continue;
          const len=Math.hypot(edge[2]-edge[0],edge[3]-edge[1]);d+=len;
          if(len>longest){longest=len;seg=edge;}
        }
        if(!seg)continue;
        const [a,b,c,d2]=seg;
        const x=(a+c)/2,y=(b+d2)/2;
        let deg=Math.atan2(d2-b,c-a)*180/Math.PI;
        if(deg>90)deg-=180;if(deg<-90)deg+=180;
        if(Math.abs(deg)<9||!allowSlope)deg=0;
        const id=type+f.n,choices=linearLabels.get(id)||[];
        choices.push({n:f.n,x,y,deg,type,ink,fs,rank,score:Math.min(d,140)+Math.min(longest,80)-centerDist(x,y)*.12});
        linearLabels.set(id,choices);
      }
    }
    const rivers=water.filter(visible);
    if(m<34)for(const f of rivers){
      batch([f]);stroke('#ceebf5',clamp(26/m,7,42));stroke('#3daee2',clamp(18/m,5,34));
      namedLine(f,1,'water-label','#096eab',13,false);
    }
    for(const f of [...tile[11],...tile[12]])if(f.n!=='청계천'&&!['대은암천','중학천(삼청동전)'].includes(f.n))namedLine(f,f.n==='한강'?1:7,'water-label','#1b709e',f.n==='한강'?14:11,false);
    const roadWidths=[0,18,16,12,8.5,5,3.5,1.7];
    for(let k=7;k>=1;k--){
      const roads=tile[k];if(!roads.length)continue;
      const width=clamp(roadWidths[k]/m,[0,3.5,3,2.5,1.9,1.2,.85,.7][k],k<=3?42:22);
      batch(roads);
      if(k<=5||m<2)stroke(k===1?'#d9b26e':k<=3?'#cdc1a3':'#c8ccca',width+(k<=4?1.5:1));
      stroke(k===1?'#ffd178':k===2?'#ffe3a0':k===3?'#fff2c9':k===7?'#fcfaf8':'#fff',width,k===7?[2.8,1.5]:[]);
      if(m<[0,35,28,18,10,3,1.5,.65][k])for(const f of roads){
        const priority=/^(세종대로|종로|을지로|청계천로|이태원로|녹사평대로|한강대로|퇴계로|강남대로|테헤란로|마포대로)$/.test(f.n);
        if(f.n)namedLine(f,priority?4:k<=3?8:15,'road-label',k<=3?'#735c32':'#586371',k<=3?11.5:10);
      }
    }
    for(const choices of linearLabels.values()){
      choices.sort((a,b)=>b.score-a.score);
      for(const [i,a] of choices.slice(0,8).entries())queue(a.n,a.x,a.y,a.rank+i*.12,a.type,a.ink,a.fs,600,'line',a.deg);
    }
    if(opt.zones){
      if(m<25){
        if(here)polygon(here,'#8069c00b',null);
        ctx.beginPath();
        for(const z of admin[2]){trace(z.rings,true);queue(z.n,px(z.c[0]),py(z.c[1]),m<12?5:10,'donglabel','#545683',m<12?13:11,700,'area');}
        stroke('#776494',m<10?1.6:1.2,[4,4]);
        if(here){ctx.beginPath();trace(here.rings,true);stroke('#6e568b',1.9,[4,4]);}
      }
      const group=m>150?admin[0]:admin[1];
      ctx.beginPath();
      for(const z of group){
        trace(z.rings,true);
        if(m>=7.5)queue(z.n,px(z.c[0]),py(z.c[1]),m>=17?1:4,'gulabel','#344868',m>150?12:14,700,'area');
      }
      stroke('#ffffffdf',3.6);stroke('#567097',m>90?1.1:1.9);
    }
    if(m<34)for(const f of rivers){
      batch([f]);stroke('#31b8eb',clamp(12/m,3,26));
    }
    if(opt.rings&&focus)for(const d of [1000,3000]){
      const r=d/m;if(r<15)continue;
      const x=px(focus.lng),y=py(focus.lat);
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);stroke('#c4422880',1.4,[5,5]);
      queue(d/1000+'km',x+r*.707,y+r*.707,6,'ringlabel','#a53922',11);
    }
    // 노선별로 한 번에 그려 역과 역 사이의 곡선과 분기가 끊기지 않게 한다.
    const routes=new Map(), inFrame=new Set();
    if(opt.metro&&m<=100)for(const f of rail){
      if(!visible(f))continue;
      const l=f.line;
      if(!routes.has(l))routes.set(l,[]);
      routes.get(l).push(f);
      const p=f.rings[0];
      for(let i=2;i<p.length;i+=2)if(clip(X(p[i-2]),Y(p[i-1]),X(p[i]),Y(p[i+1]))){inFrame.add(l.id);break;}
    }
    const order=[...routes].sort(([a],[b])=>Number(a.id===highlight)-Number(b.id===highlight));
    const railWidth=clamp(4.2-Math.log2(Math.max(1,m/3))*.62,1.6,4.2);
    for(const [line,parts] of order){
      const dim=highlight&&line.id!==highlight;
      ctx.globalAlpha=dim?.2:.94;
      ctx.beginPath();for(const f of parts)trace(f.rings,false,f.lane*(railWidth+1));
      const w=railWidth+(line.id===highlight?1.9:0);
      stroke('white',w+2.4);stroke(line.color,w);
    }
    ctx.globalAlpha=1;lineBar(inFrame);
    const action=(g,fn)=>{
      g.run=fn;
      g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fn();}});
    };
    const shownStops=opt.metro&&m<=69?stops.filter(q=>inside(px(q.lng),py(q.lat),10)):[];
    for(const q of shownStops){
      const x=px(q.lng),y=py(q.lat),transfer=q.lines.length>1, dim=highlight&&!q.lines.some(l=>l.id===highlight);
      if((m>36&&!transfer&&!highlight)||dim&&m>24)continue;
      const radius=(transfer?6.4:4.6)*(m>24?.72:1);
      const g=node('g',{class:'station'+(transfer?' transfer':''),transform:'translate('+x+' '+y+')',role:'button',tabindex:0,
        'aria-label':stationName(q)+' '+q.lines.map(l=>l.name).join(' · '),opacity:dim?.52:1});
      g.append(node('title',{},g.getAttribute('aria-label')),node('circle',{r:10,fill:'transparent'}),node('circle',{r:radius+1.5,fill:'white'}));
      if(transfer){
        g.append(node('circle',{r:radius+1,stroke:'#394c60','stroke-width':1,fill:'white'}));
        q.lines.forEach((l,i)=>{
          const part=2*Math.PI*(radius-1)/q.lines.length;
          g.append(node('circle',{r:radius-1,fill:'none',stroke:l.color,'stroke-width':3,'stroke-dasharray':[part,part*(q.lines.length-1)].join(' '),'stroke-dashoffset':-part*i}));
        });
      } else g.append(node('circle',{r:radius-1,stroke:q.lines[0].color,'stroke-width':2.7,fill:'white'}));
      action(g,()=>{station=station===q?null:q;info();draw();});
      marker.append(g);lock(x,y,2*radius+2,2*radius+2);
      const same=[origin,search].some(o=>o&&stationName(q)===o.name&&Math.hypot(px(o.lng)-x,py(o.lat)-y)<48);
      if(!same&&!dim&&(m<25||transfer||highlight))queue(stationName(q),x,y,highlight?0:transfer?1:2,'stnlabel','#152f50',m<16?12:11,700,'around');
    }
    const stationMarkers=marker;
    const shopMarkers=document.createDocumentFragment();
    const anchors=[];
    if(origin)anchors.push([origin,false]);
    if(search&&(!origin||Math.hypot(px(origin.lng)-px(search.lng),py(origin.lat)-py(search.lat))>14))anchors.push([search,true]);
    for(const [o,isSearch] of anchors){
      const x=px(o.lng),y=py(o.lat);if(!inside(x,y,15))continue;
      const matching=shownStops.find(s=>stationName(s)===o.name&&Math.hypot(px(s.lng)-x,py(s.lat)-y)<38);
      if(!matching){
        const g=node('g',{'pointer-events':'none'});
        if(isSearch)g.append(node('rect',{x:x-5,y:y-5,width:10,height:10,transform:'rotate(45 '+x+' '+y+')',fill:'#c63822',stroke:'white','stroke-width':2}));
        else g.append(node('circle',{cx:x,cy:y,r:13,fill:'#2a7cdd34'}),node('circle',{cx:x,cy:y,r:7,fill:'#126be1',stroke:'white','stroke-width':2}));
        marker.append(g);lock(x,y,17,17);
      }
      queue(o.name,matching?px(matching.lng):x,matching?py(matching.lat):y,0,'melabel',isSearch?'#ae301d':'#114684',13,700,'around');
    }
    // 가까운 가게를 묶어 번호로 표시한다. 더 확대할 수 없으면 같은 위치의 카드를 모두 보여 준다.
    const points=opt.shops?pts.filter(q=>inside(px(q.lng),py(q.lat),9)):[],groups=[];
    const gap=m>80?39:m>14?31:m>5?25:m>1?19:13;
    for(const q of points){
      const x=px(q.lng),y=py(q.lat);
      const g=groups.find(a=>q.p!==selected&&a.items[0].p!==selected&&Math.hypot(a.x-x,a.y-y)<gap);
      if(!g){groups.push({items:[q],x,y});continue;}
      g.items.push(q);g.x+=(x-g.x)/g.items.length;g.y+=(y-g.y)/g.items.length;
    }
    // 숫자 묶음만 약간 옮긴다. 단일 가게의 좌표는 그대로 둔다.
    const stopsOnScreen=shownStops.map(q=>[px(q.lng),py(q.lat),q.lines.length>1?10:7]);
    const keepFree=stopsOnScreen.concat(anchors.map(([q])=>[px(q.lng),py(q.lat),9]));
    for(const [q] of anchors){
      const half=Math.min(80,q.name.length*6.7);
      for(let x=-half+5;x<half;x+=10)keepFree.push([px(q.lng)+x,py(q.lat)-19,11]);
    }
    const pinSpace=groups.filter(g=>g.items.length===1).map(g=>[g.x,g.y,6]);
    for(const g of groups.filter(g=>g.items.length>1)){
      const radius=g.items.length>9?13:11;
      const free=(x,y)=>!keepFree.some(([a,b,r])=>(x-a)**2+(y-b)**2<(r+radius)**2)&&
        !pinSpace.some(([a,b,r])=>(x-a)**2+(y-b)**2<(r+radius)**2);
      if(!free(g.x,g.y))outer:for(const d of [5,10,15,20,25,30]){
        for(let j=0;j<12;j++){
          const x=g.x+d*Math.cos(j*Math.PI/6),y=g.y+d*Math.sin(j*Math.PI/6);
          if(inside(x,y,-radius)&&free(x,y)){g.x=x;g.y=y;break outer;}
        }
      }
      pinSpace.push([g.x,g.y,radius]);
    }
    groups.sort((a,b)=>(a.items[0].p===selected)-(b.items[0].p===selected));
    for(const group of groups){
      const {items,x,y}=group,q=items[0],n=items.length,multi=n>1,sel=q.p===selected;
      const r=multi?(n>99?15:n>9?12:10):sel?8:5.5;
      const title=multi?'가게 '+n+'곳':q.p.n+(seen(q.p)?' (가 봤어요)':'');
      const g=node('g',{class:'pin'+(multi?' cluster':q.rough?' rough':'')+(sel?' sel':'')+(seen(q.p)&&!multi?' seen':''),tabindex:0,role:'button','aria-label':title,transform:'translate('+x+' '+y+')'});
      g.append(node('title',{},title),node('circle',{r:Math.max(9,r),fill:'transparent'}),node('circle',{r,fill:multi?'#243951':seen(q.p)?'#929ba5':color(q.p.c),stroke:sel?'#14202d':'white','stroke-width':sel?2.5:1.6,'stroke-dasharray':!multi&&q.rough?'2 2':'none'}));
      if(multi)text(g,n,0,0,'number','#fff',n>999?10:11,700,'none',0);
      else if(m<5.5&&!sel){
        const name=(seen(q.p)?'✓ ':'')+(q.p.n.length>10?q.p.n.slice(0,9)+'…':q.p.n);
        queue(name,x,y,m<2?5:10,'plabel',seen(q.p)?'#66717b':'#1b292d',11.5,700,'shop');
      }
      lock(x,y,r*2+1,r*2+1);
      action(g,()=>{
        if(multi&&m>.38&&items.some(v=>Math.hypot((v.lng-q.lng)*lonScale(),(v.lat-q.lat)*meters)>5)){
          selected=null;choose(null);cards.replaceChildren();fit(items);
        }else select(items,true);
      });
      shopMarkers.append(g);
    }
    const sq=selected&&points.find(q=>q.p===selected);
    if(sq){
      const title=(seen(sq.p)?'✓ ':'')+(sq.p.n.length>16?sq.p.n.slice(0,15)+'…':sq.p.n);
      const w=Math.min(W-6,title.length*13+20),x=clamp(px(sq.lng),w/2+3,W-w/2-3),y=py(sq.lat)+(py(sq.lat)<65?29:-29);
      top.append(node('rect',{x:x-w/2,y:y-14,width:w,height:28,rx:13,fill:'#1f2d3c','pointer-events':'none'}));
      text(top,title,x,y,'sellabel','white',13,700,'none',0);lock(x,y,w,31);
    }
    // 지명과 가게 이름이 서로 겹치지 않도록 여러 위치를 확인한다.
    const used=new Set();
    labels.sort((a,b)=>a.order-b.order||a.cost-b.cost);
    for(const p of labels){
      const {x,y,n,cls,size,angle}=p, id=cls+'|'+n;
      if(used.has(id)||cls!=='melabel'&&used.has('melabel|'+n))continue;
      const len=[...n].reduce((s,c)=>s+(/[ -~]/.test(c)?.6:1),0)*size+4;
      const rad=Math.abs(angle)*Math.PI/180;
      const w=len*Math.cos(rad)+(size+4)*Math.sin(rad),h=(size+4)*Math.cos(rad)+len*Math.sin(rad);
      const dx=w/2+10,dy=h/2+10;
      const positions=p.place==='around'?[[0,-dy],[dx,0],[-dx,0],[0,dy],[dx,-dy],[-dx,-dy],[dx,dy],[-dx,dy],[0,-dy-7],[0,dy+7],[dx/2,-dy],[-dx/2,-dy],[dx/2,dy],[-dx/2,dy]]:
        p.place==='shop'?[[0,-dy],[0,dy],[dx,0],[-dx,0]]:
        p.place==='area'?[[0,0],[0,-17],[0,17],[20,0],[-20,0]]:
        p.place==='line'?[[0,0],[0,-13],[0,13],[14,0],[-14,0]]:[[0,0],[0,-15],[0,15]];
      for(const [ox,oy] of positions){
        const a=x+ox,b=y+oy;
        if(a-w/2<2||a+w/2>W-2||b-h/2<2||b+h/2>H-2||hit(a,b,w,h))continue;
        text(paint,n,a,b,cls,p.ink,size,p.weight,'#fffffff5',cls==='gulabel'?4:3,angle);
        lock(a,b,w+2,h+1);used.add(id);break;
      }
    }
    for(const a of labels)if(a.cls==='melabel'&&!used.has('melabel|'+a.n)&&inside(a.x,a.y,0)){
      const x=clamp(a.x,a.n.length*6.5+4,W-a.n.length*6.5-4),y=a.y>67?a.y-20:a.y+20;
      text(top,a.n,x,y,'melabel',a.ink,13,700,'white',4);
    }
    svg.replaceChildren(paint,shopMarkers,stationMarkers,top);
  }
  function select(items,reveal){
    selected=items[0]?.p||null;choose(selected);
    cards.replaceChildren(...items.map(q=>slip(q.p)));cards.scrollTop=0;draw();
    if(reveal&&selected&&!root.classList.contains('expanded')&&cards.getBoundingClientRect().bottom>innerHeight-10)
      cards.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'nearest'});
  }
  const ptr=new Map();let dragged=false,tapped=null;
  const relative=e=>{const r=svg.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];};
  function measure(){
    const [a,b]=[...ptr.values()];
    if(!b)return [a[0],a[1],0];
    return [(a[0]+b[0])/2,(a[1]+b[1])/2,Math.hypot(a[0]-b[0],a[1]-b[1])];
  }
  on(svg,'pointerdown',e=>{
    if(e.button!==0||ptr.size>1)return;
    if(!ptr.size){dragged=false;tapped={fn:e.target.closest('g')?.run,pos:relative(e)};}else dragged=true;
    ptr.set(e.pointerId,relative(e));svg.setPointerCapture(e.pointerId);
  });
  on(svg,'pointermove',e=>{
    if(!ptr.has(e.pointerId))return;
    const pos=relative(e);
    if(!dragged&&Math.hypot(pos[0]-tapped.pos[0],pos[1]-tapped.pos[1])<4)return;
    dragged=true;
    const [x,y,d]=measure(),[a,b]=point(x,y);
    ptr.set(e.pointerId,pos);
    const [u,v,next]=measure();
    if(d>0&&next>0)m=clamp(m*d/next,.35,3800);
    lat=b+(v-H/2)*m/meters;lng=a-(u-W/2)*m/lonScale();schedule();
  });
  on(svg,'pointerup',e=>{
    if(!ptr.delete(e.pointerId)||ptr.size||dragged)return;
    if(tapped?.fn)tapped.fn();
    else {station=null;info();select([],false);}
  });
  for(const e of ['pointercancel','lostpointercapture'])on(svg,e,ev=>{if(ptr.delete(ev.pointerId))dragged=true;});
  on(svg,'click',e=>{if(e.detail===0)e.target.closest('g')?.run?.();});
  on(svg,'wheel',e=>{e.preventDefault();zoom(e.deltaY>0?1.23:1/1.23,...relative(e));},{passive:false});
  on(svg,'dblclick',e=>{if(e.target===svg)zoom(.55,...relative(e));});
  on(svg,'keydown',e=>{
    const shifts={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if(shifts[e.key]){
      const [x,y]=shifts[e.key];lng+=x*80*m/lonScale();lat-=y*80*m/meters;schedule();
    }else if(['+','='].includes(e.key))zoom(.65);
    else if(e.key==='-')zoom(1/.65);
    else return;
    e.preventDefault();
  });
  on(document,'keydown',e=>{if(e.key==='Escape'){if(root.classList.contains('expanded'))full(false);else{station=null;info();select([],false);}}});
  on(window,'online',schedule);
  const observer=new ResizeObserver(resize);
  resize();home();observer.observe(viewport);
  if(selected)select(pts.filter(q=>q.p===selected),false);
  return {draw,destroy(){alive=false;observer.disconnect();ctrl.abort();cancelAnimationFrame(raf);document.body.classList.remove('mapopen');}};
};
