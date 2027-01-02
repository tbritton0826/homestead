const test = require('node:test');
const assert = require('node:assert/strict');

test('EPUB forwards one turn, ignores links, selection, pinch and vertical touches, and detaches', async () => {
  const {bindEpubSwipe} = await import('../src/utils/epub-swipe.js');
  const handlers = {}, turns = [];
  const rendition = {settings:{}, next:()=>turns.push('next'), prev:()=>turns.push('prev'),
    on:(key,fn)=>handlers[key]=fn, off:(key,fn)=>{assert.equal(handlers[key],fn); delete handlers[key];}};
  const unbind = bindEpubSwipe(rendition,assert.fail);
  const start = target => handlers.touchstart({target,touches:[{identifier:1,clientX:150,clientY:120}]});
  const end = (x,y=120,id=1,target) => handlers.touchend({target,touches:[],changedTouches:[{identifier:id,clientX:x,clientY:y}]});
  start();end(50);end(50);
  start();end(250);
  start();end(140);
  start();end(20,360);
  start();end(20,120,2);
  start({closest:()=>true});end(30);
  start();end(20,120,1,{ownerDocument:{getSelection:()=>({isCollapsed:false})}});
  start();handlers.touchmove({touches:[{},{}]});end(20);
  start();handlers.touchcancel();end(20);
  rendition.settings.direction='rtl'; start();end(220);
  assert.deepEqual(turns,['next','prev','next']);
  unbind();assert.deepEqual(handlers,{});
});

test('music uses tag and locked titles before filename, retaining exact playback paths',async()=>{
  const {musicSearchRows} = await import('../src/utils/library-search.js');
  const files=[{type:'audio',name:'01.mp3',path:'/a/album/01.mp3',tags:{title:'Tagged'}},
    {type:'audio',name:'02.mp3',path:'/a/album/02.mp3',metadata:{title:'Earlier'}},
    {type:'image',path:'cover.jpg'}];
  const hits=musicSearchRows([{id:'a',name:'Band',files:[...files,files[0]]}],key=>key==='track:/a/album/02.mp3'?{title:'Corrected'}:null,x=>x,()=>({}));
  assert.deepEqual(hits.map(h=>h.title),['Band','Tagged','Corrected']);
  assert.equal(hits[2].trackPath,files[1].path);
  assert.match(hits[1].searchText,/album/);
});

test('YouTube routes creators, series and individual videos without conflating equal titles',async()=>{
  const {youtubeSearchRows}=await import('../src/utils/library-search.js');
  const creators=['a','b'].map(id=>({id,name:id,videos:[{title:'First',sourcePath:'/'+id+'.mp4',series:'Travel'}]}));
  const hits=youtubeSearchRows(creators,[{id:'travel',title:'Travel',videoCount:2}],()=>({}));
  assert.equal(new Set(hits.map(h=>h.id)).size,5);
  assert.equal(hits.find(h=>h.videoPath==='/b.mp4').creatorId,'b');
  assert.equal(hits.find(h=>h.seriesId==='travel').title,'Travel');
});
