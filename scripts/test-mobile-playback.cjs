const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const express=require('express');
const {registerMobilePlayback}=require('../src/server/mobile-playback.cjs');
test('protected mobile playback serves seekable H.264/AAC at source resolution up to 1080p',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'homestead-video-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const app=express(), file=path.join(root,'fixture.mkv'), requested='/media/movies/Example + 1.mkv';
  const authorized=(req,res,next)=> req.headers.cookie==='test=1' && req.query.path===requested ? next():res.sendStatus(403);
  registerMobilePlayback(app,authorized,()=>file);
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/api/media/mobile/index.m3u8?path='+encodeURIComponent(requested);
  const headers={cookie:'test=1'};
  assert.equal((await fetch(url)).status,403);
  for(const size of ['1920x1080','640x360']){
    execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size='+size+':rate=24','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','7','-c:v','mpeg4','-q:v','6','-c:a','ac3',file],{windowsHide:true});
    const r=await fetch(url,{headers});assert.equal(r.status,200);
    const list=await r.text(), parts=list.split('\n').filter(line=>line.startsWith('part.ts'));
    assert.match(list,/#EXT-X-ENDLIST/);assert.equal(parts.length,2);
    for(const i of [1,0]){
      const part=new URL(parts[i],url);
      assert.equal((await fetch(part)).status,403);
      const result=await fetch(part,{headers});assert.equal(result.status,200);
      const ts=path.join(root,i+'.ts');
      fs.writeFileSync(ts,Buffer.from(await result.arrayBuffer()));
      const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',ts],{windowsHide:true})).streams;
      assert.equal(streams[0].codec_name,'h264');assert.equal(streams[0].pix_fmt,'yuv420p');
      assert.equal(streams[0].width+'x'+streams[0].height,size);
      assert.equal(streams[1].codec_name,'aac');
      assert.ok(Math.abs(Number(streams[0].start_time)-6*i)<0.1);
    }
    const playlist=path.join(root,'index.m3u8');
    fs.writeFileSync(playlist,list.replace(parts[0],'0.ts').replace(parts[1],'1.ts'));
    execFileSync('ffmpeg',['-v','error','-xerror','-i','index.m3u8','-f','null','-'],{windowsHide:true,cwd:root});
  }
});
