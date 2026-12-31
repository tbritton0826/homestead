const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const {metadataResponse} = require('../src/server/metadata-response.cjs');

test('metadata validates accounts and file versions without reloading unchanged content', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'hs-matches-'));
  const file = path.join(dir,'metadata-matches.json');
  const save = name => fs.writeFileSync(file,JSON.stringify({name,extra:'x'.repeat(3000)}));
  save('First');
  let reads=0;
  const app=express();
  app.get('/matches',(req,res,next)=>{
    req.homesteadAccess={user:{id:req.headers.account,role:'member'}};
    next();
  },metadataResponse(file,()=>{
    reads++;
    return JSON.parse(fs.readFileSync(file,'utf8'));
  },()=>({total:1})));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
  t.after(()=>{server.close();fs.rmSync(dir,{recursive:true,force:true})});
  const load=(tag='',account='one')=>fetch('http://127.0.0.1:'+server.address().port+'/matches',
    {headers:{account,'If-None-Match':tag}});
  const first=await load();
  const tag=first.headers.get('etag');
  assert.match(tag,/hsm1-/);
  assert.equal(first.headers.get('content-encoding'),'gzip');
  assert.equal((await first.json()).matches.name,'First');
  const hit=await load(tag);
  assert.equal(hit.status,304);
  assert.equal(await hit.text(),'');
  assert.equal(hit.headers.get('etag'),tag);
  assert.equal((await load(tag,'two')).status,200);
  assert.equal(reads,1);
  save('Other');
  const updated=await load(tag);
  assert.equal((await updated.json()).matches.name,'Other');
  assert.equal(reads,2);
  fs.writeFileSync(file,'{');
  assert.equal((await load(updated.headers.get('etag'))).status,503);
  save('Fixed');
  assert.equal((await (await load(tag)).json()).matches.name,'Fixed');
});
