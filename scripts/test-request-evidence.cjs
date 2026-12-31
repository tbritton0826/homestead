const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const requestLifecycle = require("../src/server/request-lifecycle.cjs");
const { createRequestEvidence } = require("../src/server/request-evidence.cjs");

async function test() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"request-evidence-"));
  try {
    const files = ["index.json","matches.json"].map(name=>path.join(dir,name));
    const episode = path.join(dir,"episode.mkv");
    fs.writeFileSync(episode,"test");
    const item = { id:"spin", name:"Series Exiles", files:[{path:episode},{path:path.join(dir,"missing.mkv")}] };
    const rows = {spin:item};
    const save = () => fs.writeFileSync(files[0],JSON.stringify({libraries:{tv:rows}}));
    save();
    const match = id => fs.writeFileSync(files[1],JSON.stringify({"tv:spin":{tmdbId:id,localId:"spin"}}));
    match(100);
    let builds = 0;
    const prepareRequestEvidence = createRequestEvidence(files, data=>{builds++;return data;},(m,l,i)=>m[l+":"+i.id]);
    const source = fs.readFileSync(path.resolve(__dirname,"../server.cjs"),"utf8");
    const handler = vm.runInNewContext(source.slice(source.indexOf("async function reconcileSeerrRequest"),source.indexOf("function buildSeerrSeasonStates"))+"\nreconcileSeerrRequest",{
      liveDownloads:{update:row=>row}, requestLifecycle, prepareRequestEvidence, requestImportScanErrors:new Map(), tvScanRunning:false,
      homesteadAccess:{filterMediaIndex:(req,index)=>req.denied?{libraries:{}}:index}
    });
    const poll = (req={})=>handler(req,{library:"tv",title:item.name,tmdbId:2026},{status:5},2);
    const results = await Promise.all(Array.from({length:20},()=>poll()));
    assert.equal(builds,1);
    assert.ok(results.every(row=>row.status==="needs-attention" && !row.owned));
    match(2026);
    const corrected = await poll();
    assert.equal(corrected.status,"available");
    assert.equal(corrected.owned.fileCount,1);
    assert.equal((await poll({denied:true})).owned,null);
    assert.equal(builds,2);
    rows.other = {...item,id:"other",tmdbId:2026};
    save();
    assert.equal((await poll()).owned,null);
    delete rows.other;
    save();
    fs.unlinkSync(episode);
    assert.equal((await poll()).owned,null);
    assert.equal(builds,4);
    console.log("Concurrent polls, conflicting IDs, re-match, access filtering, duplicates and missing files passed.");
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
test().catch(e=>{console.error(e);process.exitCode=1;});
