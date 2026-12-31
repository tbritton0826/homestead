const {test} = require('node:test');
const assert = require('node:assert/strict');
const {install} = require('../src/server/torrent-controls.cjs');

function setup(tv=false) {
  const base={movieId:12,seriesId:19,episodeId:21,episode:{seasonNumber:2,episodeNumber:4},
    id:1,downloadId:'oldhash',title:'First',status:'downloading',size:100,sizeleft:70,protocol:'torrent'};
  const release={indexerId:5,guid:'secret-link',protocol:'torrent',title:'Second',seeders:23,episodeIds:[21,22],approved:true};
  const state={records:[base],releases:[release],role:'owner',calls:[]};
  if(tv) state.records.push({...base,id:2,episodeId:22,episode:{seasonNumber:2,episodeNumber:5}});
  let handler;
  install({post:(path,auth,fn)=>{handler=fn}},{
    accessContext:()=>({user:{id:'a',role:state.role,readOnly:state.readOnly}}),
    canAccessLibrary:()=>!state.denied
  },()=>({baseUrl:'http://fixture',apiKey:'key',id:tv?'sonarr':'radarr'}),async (_,route,options={})=>{
    state.calls.push([route,options.method,options.body && JSON.parse(options.body)]);
    if(route.startsWith('queue?'))return {records:state.records,totalRecords:state.total??state.records.length};
    if(route.startsWith('release?')) return state.releases;
    if(options.method===state.fail)throw Error('private URL');
    if(options.method==='DELETE') state.records=state.records.filter(r=>r.downloadId!=='oldhash');
    return {};
  });
  state.run=async(action,body={})=>{
    const res={code:200,status(code){this.code=code;return this},setHeader(){},json(value){this.data=value}};
    await handler({body:{library:tv?'tv':'movies',action,...body}},res);
    return res;
  };
  state.select=async()=>{
    const id=(await state.run('queue')).data.jobs[0].id;
    const choice=(await state.run('search',{id})).data.releases[0].id;
    return {id,choice,confirmed:true};
  };
  return state;
}
test('permissions checked before provider access',async()=>{
  for(const override of [{role:'member'},{readOnly:true},{denied:true}]){
    const s=Object.assign(setup(),override);
    assert.equal((await s.run('queue')).code,403);
    assert.equal(s.calls.length,0);
  }
});
test('group a season, reject unrelated, unsafe and unseeded releases, and hide provider URLs',async()=>{
  const s=setup(true), r=s.releases[0];
  for(const patch of [{episodeIds:[21]},{seeders:0},{title:'TV.exe'},{rejected:true},{protocol:'usenet'},{title:'First'}])
    s.releases.push({...r,...patch});
  const {jobs}= (await s.run('queue')).data;
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].count,2);
  assert.equal(jobs[0].progress,30);
  const reply=await s.run('search',{id:jobs[0].id});
  assert.equal(reply.data.releases.length,1);
  assert.doesNotMatch(JSON.stringify(reply.data),/secret-link/);
  assert.match(s.calls.at(-1)[0],/seriesId=19&seasonNumber=2/);
});
test('successful switch posts only the selected cached release before removing the original',async()=>{
  const s=setup();
  const choice=await s.select();
  const res=await s.run('switch',choice);
  assert.equal(res.code,200);
  const changes=s.calls.filter(c=>c[1]);
  assert.deepEqual(changes[0],['release','POST',{guid:'secret-link',indexerId:5}]);
  assert.match(changes[1][0],/^queue\/1\?removeFromClient=true&blocklist=false&skipRedownload=true/);
  assert.equal((await s.run('switch',choice)).code,409);
});
test('failed grab, changed queue, forged choice, missing confirmation and completed transfers retain the original',async()=>{
  for(const mode of ['fail','changed','fake','confirm','finished','incomplete']){
    const s=setup(), params=await s.select();
    if(mode==='fail') s.fail='POST';
    if(mode==='changed') s.records[0].downloadId='different';
    if(mode==='fake')params.choice='injected';
    if(mode==='confirm') params.confirmed=false;
    if(mode==='finished')s.records[0].status='completed';
    if(mode==='incomplete')s.total=1001;
    const reply=await s.run('switch',params);
    assert.ok(reply.code>=400);
    assert.doesNotMatch(JSON.stringify(reply.data),/private URL/);
    assert.ok(!s.calls.some(c=>c[1]==='DELETE'));
  }
});
test('cancel disables monitoring only for the linked episodes or movie and reports partial failure',async()=>{
  for (const tv of [false,true]) {
    const s=setup(tv), params=await s.select();
    s.records.push({...s.records[0],downloadId:'unrelated',id:9,movieId:42,episodeId:70});
    const res=await s.run('cancel',params);
    assert.equal(res.code,200);
    assert.deepEqual(s.calls.find(c=>c[1]==='PUT')[2],tv?{episodeIds:[21,22],monitored:false}:{movieIds:[12],monitored:false});
    assert.equal(s.records.length,1);
    assert.equal(s.records[0].id,9);
  }
  const s=setup();s.fail='DELETE';
  const reply=await s.run('cancel',await s.select());
  assert.match(reply.data.message,/Monitoring disabled/);
  assert.equal(reply.code,409);
});
