const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fork, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { zipSync, strToU8 } = require('fflate');
const guard = require('../src/server/download-guard.cjs');
const { createActivityJobStore } = require('../src/server/activity-jobs.cjs');

async function test() {
  const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'homestead-guard-'));
  const tv = path.join(base, 'tv'), folder = path.join(tv,'Example'), downloads = path.join(base,'completed');
  const worker = fork(require.resolve('./library-watch-worker.cjs'));
  const store = createActivityJobStore({ filePath:path.join(base,'jobs.json') });
  const changes = [], statuses = [];
  worker.on('message', message => {
    if (message.type === 'download-alerts') {
      guard.recordAlerts(store,message.alerts);
      assert.equal(guard.recordAlerts(store,message.alerts),0);
    }
    if (message.type === 'change') changes.push(message);
    if (message.type === 'status') statuses.push(message);
  });
  async function until(condition) {
    for (let i=0; i<150; i++) {
      if (condition()) return;
      await wait(50);
    }
    throw Error(JSON.stringify({statuses,changes,alerts:store.read()}));
  }
  try {
    for (const file of ['trailer.MKV.ExE','fake.lnk','movie.exe.mkv','bad.BAT ','test.ps1','a.scr']) assert(guard.blockedName(file));
    for (const file of ['Episode.mkv','Example.mp4','movie.srt','poster.jpg']) assert(!guard.blockedName(file));
    fs.mkdirSync(folder,{recursive:true});
    fs.mkdirSync(downloads);
    fs.writeFileSync(path.join(folder,'fake.mkv.exe'),'inert');
    fs.writeFileSync(path.join(folder,'Example.S01E01.mkv'),'fixture');
    fs.writeFileSync(path.join(folder,'season.zip'),zipSync({'nested/episode.EXE':strToU8('inert')}));
    fs.writeFileSync(path.join(downloads,'subtitles.zip'),zipSync({'text.srt':strToU8('ok')}));
    worker.send({type:'configure',tv:[tv],downloads:[downloads]});
    await until(()=>statuses.length>=3 && store.read().length===2);
    assert(store.read().some(x=>x.notes.includes('inside ZIP')));
    fs.writeFileSync(path.join(downloads,'example.cmd'),'inert');
    await until(()=>store.read().length===3);
    assert(store.read().every(x=>x.status==='needs-attention' && !x.retryable && !x.notes.includes(base)));
    fs.writeFileSync(path.join(folder,'disguised.mkv'),'MZ inert test string');
    await until(()=>store.read().length===4);
    assert(store.read().some(x=>x.notes.includes('executable header')));
    assert.equal(changes.length,0);
    assert.equal(fs.readFileSync(path.join(downloads,'example.cmd'),'utf8'),'inert');
    execFileSync(process.execPath,[require.resolve('./scanners/scan-media.cjs'),'--library','tv','--folder',tv],
      {env:{...process.env,MEDIA_ROOT:base,HOMESTEAD_DATA_DIR:base}});
    const index = JSON.parse(fs.readFileSync(path.join(base,'media-index.json')));
    assert.deepEqual(Object.values(index.libraries.tv).flatMap(item=>item.files.map(f=>f.name)),['Example.S01E01.mkv']);
    console.log('Download guard: scanner exclusion, ZIP inspection, live alerts, deduplication and file preservation passed.');
  } finally {
    const done = once(worker,'exit');
    worker.kill();
    await done;
    fs.rmSync(base,{force:true,recursive:true,maxRetries:3});
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
