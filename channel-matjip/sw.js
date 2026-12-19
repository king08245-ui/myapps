// 앱을 배포할 때마다 버전을 올린다. 지도 인덱스와 상세 조각은 항상 같은 버전을 쓴다.
const VERSION = 'channel-matjip-v8';
const PREFIX = 'channel-matjip-';
const SHELL = ['./','./index.html','./manifest.webmanifest','./places.json','./privacy.html',
  './map.css','./atlas.js','./map.js','./maps/index.js','./maps/zones.js','./maps/metro.js',
  './maps/details.js','./maps/curves.js','./map-sources.html','./icons/apple-touch-icon.png',
  './icons/icon-192.png','./icons/icon-512.png','./icons/maskable-512.png'];
const FONT_HOSTS = ['fonts.googleapis.com','fonts.gstatic.com'];
self.addEventListener('install',e=>{
  e.waitUntil((async()=>{
    const c=await caches.open(VERSION);
    await c.addAll(SHELL.map(u=>new Request(u,{cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    for(const k of await caches.keys())if(k.startsWith(PREFIX)&&k!==VERSION)await caches.delete(k);
    await self.clients.claim();
  })());
});
// 지도 조각은 본 지역만 보관한다. 다른 앱의 캐시는 조회하거나 변경하지 않는다.
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET' || (!r.url.startsWith(self.registration.scope)&&!FONT_HOSTS.includes(u.hostname)))return;
  const update=r.mode==='navigate'||u.pathname.endsWith('/places.json');
  const key=u.origin===location.origin?new Request(u.origin+u.pathname):r;
  const cache=caches.open(VERSION);
  const saved=cache.then(c=>c.match(key));
  const net=(async()=>{
    const m=await saved;
    if(m&&!update)return m;
    const res=await fetch(r);
    if(res.ok||res.type==='opaque'){
      const copy=res.clone();
      try{await (await cache).put(key,copy);}catch{}
    }
    return res;
  })();
  e.waitUntil(net.then(()=>{},()=>{}));
  e.respondWith((async()=>{
    const m=await saved;
    if(!m)return net;
    if(!update)return m;
    if(r.mode!=='navigate')return m;
    return Promise.race([net.then(res=>res.ok?res:m,()=>m),new Promise(resolve=>setTimeout(()=>resolve(m),3000))]);
  })());
});
