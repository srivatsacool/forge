import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
import type { Plugin } from "vite";

// Cache only files that actually shipped. Never intercept purchases, API or remote evidence.
export function offlineBundle(): Plugin {
  let dist: string;
  return {
    name: "forge-offline",
    apply: "build",
    configResolved(config) {
      dist = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = readdirSync(dist, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && f.name !== "sw.js")
        .map((f) =>
          relative(dist, resolve(f.parentPath, f.name)).split(sep).join("/"),
        )
        .sort();
      const hash = createHash("sha256");
      for (const name of files)
        hash.update(name).update(readFileSync(resolve(dist, name)));
      const cache = "forge-static-" + hash.digest("hex").slice(0, 20);
      const manifest = files.map((f) => "/" + f);
      const sw = `
 const version=${JSON.stringify(cache)}
 const urls=${JSON.stringify(manifest)}
 self.addEventListener('install',event=>{
  event.waitUntil(caches.open(version).then(async cache=>{
   await cache.addAll(urls.map(url=>new Request(url,{cache:'reload'})))
   await self.skipWaiting()
  }))
 })
 self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
   await self.clients.claim()
   for(const name of await caches.keys()){
    if(name.startsWith('forge-static-')&&name!==version)await caches.delete(name)
   }
  })())
 })
 self.addEventListener('fetch',event=>{
  const request=event.request
  const url=new URL(request.url)
  if(request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/'))return
  const navigation=request.mode==='navigate'&&['','factory','supply-map','decisions','futures'].includes(url.pathname.split('/')[1])
  if(!navigation&&!urls.includes(url.pathname))return
  event.respondWith((async()=>{
    const cache=await caches.open(version)
    if(navigation){
      try{
       const response=await fetch(request)
       if(response.ok)return response
      }catch{}
    }
    return await cache.match(navigation?'/index.html':url.pathname)||fetch(request)
  })())
 })
 `;
      writeFileSync(resolve(dist, "sw.js"), sw);
    },
  };
}
