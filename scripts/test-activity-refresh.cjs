const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const client = import('../src/utils/activity-refresh.js');
const source = fs.readFileSync(require.resolve('../server.cjs'), 'utf8');
const routes = source.slice(source.indexOf('function getActivityItems()'), source.indexOf('app.post("/api/activity/cleanup-completed"'));
const cleanup = source.slice(source.indexOf('app.post("/api/activity/cleanup-completed"')).split('\n});')[0] + '\n});';

function fixture() {
  const data = {jobs:[], intake:[], posts:0, writes:0};
  const handlers = {};
  const register = (path, auth, fn) => { handlers[path] = fn; };
  vm.runInNewContext(routes + cleanup, {
    app: {get:register, post:register, delete:register, patch:register},
    homesteadAccess:{requireAdmin(){}, accessContext:()=>({user:{role:'owner'}})},
    activityJobStore:{ read:()=>data.jobs, write:rows=>{data.jobs=rows;data.writes++;} },
    activityDataPath:'queue', readIntakeCollection:()=>data.intake,
    writeJsonFile:(_,rows)=>{data.intake=rows;data.writes++;}, getIntakeItemCode:()=>''
  });
  const request = async (url,options) => {
    const [path,summary] = url.split('?');
    if(options.method === 'POST') {
      data.posts++;
      if(data.fail) throw Error('offline');
      if(data.retry) data.jobs[0].status='processing';
    }
    let body;
    handlers[path]({query:{summary:summary?'1':''}}, {json:value=>{body=value;}});
    return {ok:true,json:async()=>body};
  };
  const memory = new Map();
  const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
  return {data,request,storage};
}

test('saved opt-in clears 57 completed scans, retains 13 review rows and handles later completions', async()=>{
  const {refreshActivity,activityPreference}=await client;
  const {data,request,storage}=fixture();
  storage.setItem('homestead-activity-auto-remove-completed','true');
  const key=activityPreference({role:'owner',id:'a'},storage);
  assert.equal(storage.getItem(activityPreference({role:'admin',id:'b'},storage)),null);
  data.jobs=Array.from({length:70},(_,id)=>({id,activityType:'library-scan',status:id<57?'completed':'needs-attention'}));
  const [list,counts]=await Promise.all([false,true].map(s=>refreshActivity(key,s,request,storage)));
  assert.equal(list.items.length,13);
  assert.equal(counts.needsAttentionCount,13);
  assert.equal(counts.completedCount,0);
  assert.equal(data.posts,1);
  assert.equal(data.writes,1);
  await refreshActivity(key,false,request,storage);
  assert.equal(data.posts,1);
  data.jobs.push({id:71,status:'completed'});
  data.intake=[{id:72,status:'completed'},{id:73,status:'pending'}];
  await refreshActivity(key,true,request,storage);
  assert.equal(data.jobs.length,13);
  assert.equal(data.intake.length,1);
  assert.equal(data.intake[0].status,'pending');
});

test('disabled, failed and retried cleanup never discard unresolved work',async()=>{
  const {refreshActivity}=await client;
  const {data,request,storage}=fixture();
  data.jobs=['completed','queued','needs-attention','cancelled','failed','processing'].map((status,id)=>({id,status}));
  await refreshActivity('k',false,request,storage);
  assert.equal(data.posts,0);
  storage.setItem('k','true');
  data.fail=true;
  const result=await refreshActivity('k',false,request,storage);
  assert.equal(result.cleanupError,'offline');
  assert.equal(result.items.length,6);
  data.fail=false; data.retry=true;
  const retried=await refreshActivity('k',false,request,storage);
  assert.equal(retried.items[0].status,'processing');
  assert.equal(retried.items.length,6);
  assert.equal(data.writes,0);
});
