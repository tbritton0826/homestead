const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fork } = require("node:child_process");
const delay = require("node:timers/promises").setTimeout;

if (process.argv.includes("--worker")) {
  const interval = global.setInterval;
  global.setInterval = (fn, ms) => {
    assert.ok([60000,3600000].includes(ms));
    process.on("message", m => { if (m.type === (ms === 60000 ? "roots" : "tick")) fn(); });
    return interval(fn, ms);
  };
  if (process.argv.includes("--silent")) {
    // Simulate a share that never reports filesystem events.
    fs.watch = () => ({on() {}, close() {}});
  }
  require("./library-watch-worker.cjs");
} else {
  test().catch(error => { console.error(error); process.exitCode = 1; });
}

async function test() {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "watch-test-"));
  const worker = fork(__filename, ["--worker"]);
  const changes = [], statuses = [];
  worker.on("message", m => {
    if (m.type === "error") throw Error(m.message);
    if (m.library !== "tv") return;
    if (m.type === "change") changes.push(m);
    if (m.type === "status") statuses.push(m);
  });
  async function waitFor(condition) {
    for (let i = 0; i < 150; i++) {
      if (condition()) return;
      await delay(50);
    }
    throw Error(JSON.stringify({changes, statuses}));
  }
  try {
    worker.send({type:"configure", tv:[root]});
    await waitFor(() => statuses.length);
    for (const name of ["poster.jpg","info.nfo","copy.part","._film.mp4","notes.txt"])
      fs.writeFileSync(path.join(root,name),"test");
    await delay(1250);
    assert.equal(changes.length,0);
    const dir = path.join(root,"season");
    fs.mkdirSync(dir);
    const file = path.join(dir,"one.mkv");
    fs.writeFileSync(file,"a");
    fs.writeFileSync(path.join(dir,"two.mp4"),"b");
    await waitFor(() => statuses.at(-1).snapshotItems === 2);
    assert.equal(changes.length,1);
    fs.appendFileSync(file,"more");
    await waitFor(() => changes.length === 2);
    worker.send({type:"tick"});
    await waitFor(() => statuses.at(-1).source === "fallback");
    assert.equal(changes.length,2);
    fs.rmSync(dir,{recursive:true});
    await waitFor(() => statuses.at(-1).snapshotItems === 0);
    assert.equal(changes.length,3);
    for (const change of changes) assert.deepEqual(change.titles, ["season"]);
    await testSilentMove();
    console.log("Watcher burst, sidecars, replacement, fallback and removal passed");
  } finally {
    worker.kill();
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
}

async function testSilentMove() {
  const base = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"silent-movie-"));
  const root = path.join(base,"movies");
  fs.mkdirSync(root);
  const worker = fork(__filename, ["--worker","--silent"]);
  const changes = [];
  const nextStatus = source => new Promise((resolve,reject) => {
    const timer = setTimeout(()=>reject(Error("No watcher status: "+source)),5000);
    function receive(message) {
      if (message.library==="movies" && message.type==="status" && message.source===source) {
        clearTimeout(timer);
        worker.off("message",receive);
        resolve(message);
      }
    }
    worker.on("message",receive);
  });
  worker.on("message",message=>{ if (message.type==="change") changes.push(message); });
  try {
    const ready = nextStatus("startup");
    worker.send({type:"configure",movies:[root]});
    await ready;
    for (let n=0;n<12;n++) {
      const dir = path.join(base,"Movie "+n);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir,"main.mkv"),"movie");
      fs.renameSync(dir,path.join(root,"Movie "+n));
    }
    const batch=nextStatus("root-check");
    worker.send({type:"roots"});
    assert.equal((await batch).snapshotItems,12);
    assert.equal(changes.length,1);
    assert.equal(new Set(changes[0].titles).size,12);
    fs.mkdirSync(path.join(root,"artwork only"));
    fs.writeFileSync(path.join(root,"artwork only","poster.jpg"),"photo");
    const idle=nextStatus("fallback");
    worker.send({type:"roots"});
    worker.send({type:"roots"});
    worker.send({type:"tick"});
    await idle;
    assert.equal(changes.length,1);
    console.log("Missed directory events recovered in one targeted batch without idle scans");
  } finally {
    worker.kill();
    fs.rmSync(base,{recursive:true,force:true,maxRetries:3});
  }
}
