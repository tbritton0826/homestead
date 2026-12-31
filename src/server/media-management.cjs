'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');

const bin = '.homestead-bin';
const check = (ok, message) => { if (!ok) throw Object.assign(new Error(message), { safe:true }); };
const hash = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const video = /\.(mp4|mkv|mov|avi|webm|m4v)$/i;
const ioRead = file => JSON.parse(fs.readFileSync(file,'utf8'));
function atomic(file,data) {
  const temp = file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
  fs.renameSync(temp,file);
}
function catalog(index,library) {
  const items=[];
  for (const [key,item] of Object.entries(index.libraries[library] || {})) {
    const title = item.folderName || item.displayTitle || item.name || key;
    for (const file of item.files || []) {
      const src=file.sourcePath;
      if (file.type !== 'video' || !src || !video.test(src)) continue;
      const name=path.basename(src);
      const season=library==='tv' ? Number(name.match(/S(\d{1,3})E\d+/i)?.[1] ??
        path.basename(path.dirname(src)).match(/^Season[ ._-]*(\d+)$/i)?.[1] ?? -1) : -1;
      items.push({key,title,library,name,season,src,size:file.size,modified:file.modifiedAt,
        id:hash([library,key,src,file.size,file.modifiedAt])});
    }
  }
  return items;
}
// Parse large indexes off the HTTP thread, only when management is opened.
if (!isMainThread && workerData?.managementIndex)
  parentPort.postMessage(catalog(ioRead(workerData.managementIndex),workerData.library));
function loadIndex(file,library) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{managementIndex:file,library}});
    worker.once('message',resolve);
    worker.once('error',reject);
    worker.once('exit',code=>{ if(code) reject(Error('Index unavailable')); });
  });
}
function absent(file) {
  try { fs.lstatSync(file); return false; } catch(e) { if(e.code==='ENOENT') return true; throw e; }
}
function safeDir(dir) {
  check(fs.lstatSync(dir).isDirectory() && fs.realpathSync(dir)===dir,'Missing directory or symbolic link. Check your mounts.');
}
function inspect(item,roots,stored=false) {
  const src=item.src;
  const root=roots.map(r=>path.resolve(r)).find(r=>r!==path.parse(r).root && src.startsWith(r+path.sep));
  check(root && src===path.resolve(src) && video.test(src),'File outside configured library.');
  const parts=path.relative(root,src).split(path.sep);
  check(parts.length>=2 && !parts.some(p=>!p || p.startsWith('.') || /[\\/\0]/.test(p)), 'Invalid library path.');
  safeDir(root);
  safeDir(path.dirname(src));
  const folder=path.join(path.dirname(src),bin);
  const target=path.join(folder,item.id+'.trash');
  check(/^[a-f0-9]{64}$/.test(item.id),'Invalid selection.');
  if (stored || !absent(folder)) safeDir(folder);
  const stat=fs.lstatSync(stored ? target : src);
  check(stat.isFile() && stat.size===item.size && stat.mtime.toISOString()===item.modified &&
    (!item.inode || item.inode===String(stat.ino)), 'File changed. Rescan and review your selection.');
  return {folder,target,top:parts[0],inode:String(stat.ino)};
}
function createManager({dir,roots,scan,scanning,provider,arr,read=loadIndex}) {
  const journal=path.join(dir,'managed-video-history.json');
  const index=path.join(dir,'media-index.json');
  let locked=false;
  function state() {
    const data=absent(journal)?{items:[],days:0}:ioRead(journal);
    check(Array.isArray(data.items),'Recycle bin unavailable.');
    return data;
  }
  function save(data){atomic(journal,data);}
  function purge(item) {
    check(item.state==='trash','Only recycled files can be permanently deleted.');
    const {target}=inspect(item,roots(item.library),true);
    fs.unlinkSync(target);
  }
  function expire(now=Date.now()) {
    if (locked || scanning()) return;
    const data=state();
    if (![7,30,60,90].includes(data.days)) return;
    for (const item of [...data.items]) {
      if (item.state!=='trash' || !(Date.parse(item.date)+data.days*86400000<=now)) continue;
      try { purge(item); } catch { continue; }
      data.items.splice(data.items.indexOf(item),1);
      save(data);
    }
  }
  async function execute(body,user) {
    const {library,action,ids}=body;
    check(['movies','tv'].includes(library),'Choose Movies or TV.');
    check(!locked,'Another media change is in progress.');
    if (action==='list') {
      const items=body.bin ? state().items.filter(r=>r.library===library) : await read(index,library);
      return {days:state().days, items:items.map(({id,key,title,name,size,season,date,state})=>({id,key,title,name,size,season,date,state}))};
    }
    check(body.confirmed===true,'Confirm this action first.');
    const data=state();
    if (action==='retention') {
      check([0,7,30,60,90].includes(body.days),'Invalid retention.');
      data.days=body.days; save(data); return {message:'Retention updated for both libraries.'};
    }
    check(!scanning(),'A scan is running. Try again after it finishes.');
    check(['hide','trash','restore','purge','delete'].includes(action),'Invalid action.');
    check(Array.isArray(ids) && ids.length && ids.length<=2000 && new Set(ids).size===ids.length,'Select 1–2,000 unique files.');
    locked=true;
    const changed=new Set();
    let count=0, warning='',providerMessage='';
    try {
      const active=!['restore','purge'].includes(action);
      const all=active ? await read(index,library) : data.items.filter(r=>r.library===library);
      const byId=new Map(all.map(r=>[r.id,r]));
      const selected=ids.map(id=>byId.get(id));
      check(selected.every(Boolean),'Selection changed. Refresh and try again.');
      const folders=roots(library);
      const prior=new Set(data.items.map(r=>r.src));
      const plans=selected.map(item=>{
        check(!active || !prior.has(item.src),'A previous copy is already hidden or recycled. Review the bin first.');
        const info=inspect(item,folders,item.state==='trash');
        if(action==='restore' && item.state==='trash') check(absent(item.src),'A file already exists there. Nothing was overwritten.');
        if(action==='purge') check(item.state==='trash','Hidden files must be restored first.');
        if(active) check(absent(info.target),'Recycle destination already exists.');
        return {item,...info};
      });
      check(!scanning(),'A scan started. Try again shortly.');
      if(active && (body.removeProvider===true || body.clearHistory===true)) {
        const keys=new Set(selected.map(i=>i.key));
        const names=new Set(plans.map(p=>p.top));
        check(keys.size===1 && names.size===1 && all.filter(i=>keys.has(i.key)).length===ids.length,
          'Select all files of one title for service or history changes.');
        const cfg=provider(library), type=library==='movies'?'movie':'series';
        const records=await arr(cfg,type);
        const matches=records.filter(r=>r.path && names.has(path.basename(r.path)));
        check(matches.length===1 && Number.isSafeInteger(matches[0].id),'No unique matching provider folder. No changes made.');
        const record=matches[0];
        if(record.movieFile?.relativePath) check(selected.some(i=>path.basename(i.src)===path.basename(record.movieFile.relativePath)),
          'Provider video differs from the selection. No changes made.');
        let tmdb=record.tmdbId;
        if(body.clearHistory===true) check(Number.isSafeInteger(tmdb) && tmdb>0,'No matching TMDB identifier.');
        check(!scanning(),'A scan started. Try again shortly.');
        if(body.removeProvider===true) {
          await arr(cfg,type+'/'+record.id+'?deleteFiles=false&addImportExclusion=false',{method:'DELETE'});
          providerMessage=' Removed from '+cfg.label+'.';
        }
        if(body.clearHistory===true) {
          const file=path.join(dir,'requests.json');
          const history=ioRead(file);
          const before=history[library].length;
          history[library]=history[library].filter(r=>!((String(r.tmdbId)===String(tmdb) || r.id==='tmdb-'+tmdb) &&
            (!r.requestedByUserId || r.requestedByUserId===user.id)));
          atomic(file,history);
          providerMessage+=' Cleared '+(before-history[library].length)+' local requests. Seerr history is separate.';
        }
      }
      for (const {item,folder,target,top,inode} of plans) {
        inspect(item,folders,item.state==='trash');
        if (active) {
          const record={...item,inode,date:new Date().toISOString(),state:action==='hide'?'hidden':'trash'};
          if(action!=='hide') {
            if(absent(folder)) fs.mkdirSync(folder,{mode:0o700});
            safeDir(folder);
            check(absent(target),'Recycle destination changed.');
          }
          // Write the recovery record before moving a file.
          data.items.push(record); save(data);
          if(action!=='hide') {
            try { fs.renameSync(item.src,target); }
            catch(err) { data.items.pop(); save(data); throw err; }
          }
          changed.add(top);
          if(action==='delete') {
            purge(record);
            data.items.pop(); save(data);
          }
        } else {
          if(action==='purge') purge(item);
          else if(item.state==='trash') {
            // Hard-link creation fails atomically if a replacement occupies the original name.
            fs.linkSync(target,item.src);
            fs.unlinkSync(target);
          }
          data.items.splice(data.items.indexOf(item),1); save(data);
          if (action==='restore') changed.add(top);
        }
        count++;
        if(count%10===0) await new Promise(resolve=>setImmediate(resolve));
      }
    } catch(err) {
      warning=err.safe ? err.message : 'Operation stopped. Check the service, file permissions and mounts.';
      if(!count && !changed.size && !providerMessage) check(false,warning);
    } finally {
      if(changed.size) {
        try { await scan(library,[...changed]); }
        catch { warning+=' Library refresh failed. Rescan when storage is available.'; }
      }
      locked=false;
    }
    return {count,message:count+' of '+ids.length+' files processed.'+providerMessage+(warning?' '+warning:'')};
  }
  return {execute,expire};
}
function install(app,access,config) {
  const manager=createManager(config);
  const timer=setInterval(()=>{try{manager.expire();}catch{console.warn('Recycle bin cleanup deferred.');}},3600000);
  timer.unref();
  app.post('/api/media-management',access.requireSession,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const user=access.accessContext(req).user;
    if(user?.role!=='owner' || user.readOnly || !req.is('application/json') ||
      !['movies','tv'].includes(req.body?.library) || !access.canAccessLibrary(req,req.body.library))
      return res.status(403).json({ok:false,message:'Writable owner access required.'});
    try { res.json({ok:true,...await manager.execute(req.body,user)}); }
    catch(e) { res.status(409).json({ok:false,message:e.safe?e.message:'Storage unavailable. Check library mounts and permissions.'}); }
  });
}
module.exports={install,createManager,catalog};
