const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {execFileSync}=require('node:child_process');
const {createManager,install}=require('../src/server/media-management.cjs');
const {createLiveDownloads}=require('../src/server/live-downloads.cjs');

function fixture(t,library='tv') {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hs-video-test-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,library), title=path.join(root,'Demo (2021)');
  fs.mkdirSync(title,{recursive:true});
  const names=['Demo S01E01.mkv','Demo S01E02.mp4','Demo S02E01.mp4','poster.jpg'];
  for(const name of names) fs.writeFileSync(path.join(title,name),name);
  function scan(id,titles){
    const args=['--library',id];
    if(titles) args.push('--managed-change','--watch-titles='+Buffer.from(JSON.stringify(titles)).toString('base64url'));
    execFileSync(process.execPath,[require.resolve('./scanners/scan-media.cjs'),...args],
       {env:{...process.env,MEDIA_ROOT:dir,HOMESTEAD_DATA_DIR:dir},stdio:'pipe'});
  }
  scan(library);
  const calls=[];
  const deps={dir,scan,scanning:()=>false, roots:()=>[root],provider:()=>({label:'Radarr'}),
    arr:async(_,url,opts)=>{calls.push([url,opts]);return [{id:4,path:'/elsewhere/Demo (2021)',tmdbId:33}];}};
  const service=createManager(deps);
  const run=(action,ids=[],options={})=>service.execute({library,action,ids,confirmed:true,...options},{id:'owner'});
  const list=async(bin=false)=>(await run('list',[],{bin})).items;
  return {dir,root,title,names,scan,run,list,service,calls,deps};
}
test('bulk season, rename collisions, hide across full scans, restore and purge',async t=>{
  const {list,run,title,names,scan}=fixture(t);
  const files=await list(), season=files.filter(i=>i.season===1).map(i=>i.id);
  assert.equal(season.length,2);
  assert.equal((await run('trash',season)).count,2);
  assert.equal((await list()).length,1);
  const src=path.join(title,names[0]);
  fs.writeFileSync(src,'replacement');
  await assert.rejects(run('restore',season),/exists/);
  assert.equal(fs.readFileSync(src,'utf8'),'replacement');
  fs.unlinkSync(src);
  await run('restore',season);
  assert.equal(fs.readFileSync(src,'utf8'),names[0]);
  await run('hide',season);
  scan('tv');
  assert.equal((await list()).length,1);
  assert.equal(fs.existsSync(src),true);
  await assert.rejects(run('purge',season),/Hidden/);
  await run('restore',season);
  const all=(await list()).map(i=>i.id);
  await run('trash',all);
  assert.equal((await list()).length,0);
  assert.equal((await list(true)).length,3);
  await run('purge',all);
  assert.equal((await list(true)).length,0);
  assert.ok(fs.existsSync(path.join(title,'poster.jpg')));
});
test('no auto-purge without opt-in and hidden files survive expiry',async t=>{
  const {list,run,service}=fixture(t);
  const [a,b]=await list();
  await run('hide',[a.id]);
  await run('trash',[b.id]);
  service.expire(Date.now()+100*86400000);
  assert.equal((await list(true)).length,2);
  await run('retention',[],{days:7});
  service.expire(Date.now()+8*86400000);
  assert.deepEqual((await list(true)).map(i=>i.id),[a.id]);
});
test('owner-only, explicit confirmation, foreign id, stale selection and symlink defenses',async t=>{
  const {list,run,title,names,dir,deps}=fixture(t);
  let handler;
  install({post:(route,guard,h)=>{handler=h;}},{accessContext:()=>({user:{role:'member'}})},deps);
  let code;
  await handler({}, {setHeader(){},status(c){code=c;return this;},json(){}});
  assert.equal(code,403);
  const ids=(await list()).map(i=>i.id);
  await assert.rejects(run('delete',ids,{confirmed:false}));
  await assert.rejects(run('trash',['../../bad']));
  const file=path.join(title,names[1]);
  fs.writeFileSync(file,'changed');
  await assert.rejects(run('delete',ids),/changed/);
  assert.ok(fs.existsSync(path.join(title,names[0])));
  const other=path.join(dir,'other');
  fs.mkdirSync(other);
  fs.symlinkSync(other,path.join(title,'.homestead-bin'),'junction');
  await assert.rejects(run('trash',[ids[0]]),/symbolic/);
});
test('provider removal never deletes provider files, history scoped to owner',async t=>{
  const {list,run,dir,calls}=fixture(t,'movies');
  const file=path.join(dir,'requests.json');
  fs.writeFileSync(file,JSON.stringify({movies:[{tmdbId:33},{tmdbId:33,requestedByUserId:'someone'}]}));
  const ids=(await list()).map(i=>i.id);
  await assert.rejects(run('trash',ids.slice(1),{removeProvider:true}));
  assert.equal(calls.length,0);
  const result=await run('delete',ids,{removeProvider:true,clearHistory:true});
  assert.equal(result.count,3);
  assert.deepEqual(calls[1],['movie/4?deleteFiles=false&addImportExclusion=false',{method:'DELETE'}]);
  assert.equal(JSON.parse(fs.readFileSync(file)).movies[0].requestedByUserId,'someone');
});
test('Deluge overrides stale Seerr progress, shares polling, exact hash and percent units',async()=>{
  let n=0;
  const api=createLiveDownloads(()=>({url:'http://deluge',password:'test'}),()=>null,null,
    async(_,opts)=>{
      n++;
      const auth=JSON.parse(opts.body).method==='auth.login';
      if(!auth) assert.equal(opts.headers.Cookie,'session=test');
      return {ok:true,headers:new Headers({'set-cookie':'session=test; HttpOnly'}),json:async()=>({result:auth?true:{abc:{progress:40},def:{progress:1}}})};
    });
  const row={library:'movies',status:'downloading',attemptedDownloadId:'ABC',percent:13};
  const results=await Promise.all(Array.from({length:20},()=>api.update(row)));
  assert.equal(n,2);
  assert.ok(results.every(r=>r.percent===40 && r.progressSource==='Deluge'));
  assert.equal((await api.update({...row,attemptedDownloadId:'DEF'})).percent,1);
  assert.equal((await api.update({...row,attemptedDownloadId:'other'})).percent,13);
  assert.equal((await api.update({...row,status:'available'})).status,'available');
  const stale=await api.update({...row,status:'importing',percent:100});
  assert.equal(stale.status,'downloading');
  assert.equal(stale.percent,40);
});
test('Arr uses bytes left only for matching jobs when no Deluge connection',async()=>{
  const api=createLiveDownloads(()=>({}),()=>({apiKey:'test',baseUrl:'test',label:'Radarr'}),
    async()=>({records:[{downloadId:'xyz',movie:{tmdbId:775},size:100,sizeleft:60}]}));
  const row={library:'movies',status:'downloading',tmdbId:775,percent:13};
  assert.equal((await api.update(row)).percent,40);
  assert.equal((await api.update({...row,attemptedDownloadId:'unknown'})).percent,13);
});
