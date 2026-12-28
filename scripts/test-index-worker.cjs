const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const {createIndexHandler} = require('../src/server/index-handler.cjs');

test('worker rechecks permissions on every request, preserves live edits and recovers from broken JSON', async t => {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'homestead-worker-'));
  const file=path.join(dataDir,'media-index.json');
  const app=express();
  const setup={folderMappings:{personal:[path.join(dataDir,'profiles')]}};
  const profile=path.join(dataDir,'profiles','Example');
  fs.mkdirSync(profile,{recursive:true});
  const save=name=>fs.writeFileSync(path.join(profile,'metadata.json'),JSON.stringify({name,privateNotes:'secret'}));
  save('First');
  fs.writeFileSync(file,JSON.stringify({libraries:{movies:{a:{title:'Movie',extra:'x'.repeat(4096)}},music:{b:{title:'Song'}}}}));
  app.get('/index',createIndexHandler({dataDir,readSetupConfig:()=>setup,policy:req=>({
    access:{user:{},adultSublibraryAccess:{personalProfiles:true}},
    enabled:['adult'],allowed:[req.headers.library]
  })}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
  t.after(()=>{server.close();fs.rmSync(dataDir,{recursive:true,force:true})});
  const read=(library,extra={})=>fetch('http://127.0.0.1:'+server.address().port+'/index',{headers:{library,'x-homestead-index':'1',...extra}});
  const first=await read('movies');
  assert.equal(first.status,200);
  assert.equal(first.headers.get('content-encoding'),'gzip');
  const original=await first.json();
  assert.equal(original.libraries.movies.a.title,'Movie');
  assert.deepEqual(original.libraries.music,{});
  assert.equal(original.personal.Example.privateNotes,undefined);
  const validator={'if-none-match':first.headers.get('etag')};
  const [same,other]=await Promise.all([read('movies',validator),read('music',validator)]);
  assert.equal(same.status,304);
  assert.equal(other.status,200);
  const limited=await other.json();
  assert.deepEqual(limited.libraries.movies,{});
  assert.equal(limited.libraries.music.b.title,'Song');
  save('Second');
  assert.equal((await (await read('movies',validator)).json()).personal.Example.name,'Second');
  fs.writeFileSync(file,'{');
  assert.equal((await read('movies')).status,503);
  fs.writeFileSync(file,'{}');
  assert.equal((await (await read('movies',{'x-homestead-index':'0'})).json()).liveProfilesAt.length,24);
});
