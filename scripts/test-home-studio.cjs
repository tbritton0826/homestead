const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const studio = import('../src/utils/home-studio.js');

test('Home defaults leave existing styles alone and share a page scope with iOS',async()=>{
  const {homeScope,homeStyle,homeLook,cleanHome} = await studio;
  assert.deepEqual(homeScope,{bucket:'pages',scopeId:'home:studio'});
  assert.deepEqual(homeStyle(cleanHome(null)),{});
  assert.deepEqual(homeStyle({look:homeLook('Default')}),{});
  const swift=fs.readFileSync('companion/ios/Tests/AppearanceCollectionsTests.swift','utf8');
  const sample=JSON.parse(swift.match(/let input = ##"(.*)"##/)[1]).config.pages[homeScope.scopeId].homeStudio;
  assert.deepEqual(cleanHome(sample),sample);
  const device=cleanHome({tileSize:999,grid:false,music:'',spacing:0});
  const resolved={...sample,...device};
  assert.equal(resolved.grid,false);
  assert.equal(resolved.tileSize,220);
  assert.equal(resolved.spacing,6);
  assert.equal(resolved.music,'');
  assert.equal(resolved.look.theme,'Aurora');
  assert.equal(sample.grid,true);
  assert.equal(homeStyle(resolved)['--hs-alpha'],'72%');
});
test('Custom themes cannot inject arbitrary styles', async()=>{
  const {cleanHome,homeStyle}=await studio;
  const safe=homeStyle(cleanHome({look:{theme:'Custom',base:'url(javascript:bad)',accent:'#123456',opacity:300}}));
  assert.equal(safe['--hs-accent'],'#123456');
  assert.equal(safe['--hs-alpha'],'100%');
  assert.match(safe['--hs-base'],/^#[a-f0-9]{6}$/);
});
test('background media comes only from currently indexed files, excluding ambiguous keys',async()=>{
  const {homeMedia}=await studio;
  const libraries={movies:{one:{files:[{path:'/media/Trailer.mp4'},{path:'https://example.com/Trailer.mp4'}]}},
    music:{two:{files:[{sourcePath:'/media/file.mp3'}]}},
    photos:{three:{files:[{path:'/album/a/1.jpg'},{path:'/album/b/1.jpg'},{path:'/album/b/2.jpg'}]}},
    personal:{secret:{files:[{path:'/private/photo.jpg'}]}}};
  assert.deepEqual(homeMedia(libraries).map(x=>x.key),['photos:three/2.jpg','movies:one/Trailer.mp4','music:two/file.mp3']);
  delete libraries.movies;
  assert.ok(!homeMedia(libraries).some(x=>x.kind==='video'));
});

test('Movies and iOS share caption settings, with bounded per-device overrides',async()=>{
  const {cleanHome}=await studio;
  const swift=fs.readFileSync('companion/ios/Tests/AppearanceCollectionsTests.swift','utf8');
  const input=JSON.parse(swift.match(/let moviesJSON = ##"(.*)"##/)[1]).config.pages['movies:studio'].homeStudio;
  assert.deepEqual(cleanHome(input),input);
  const device=cleanHome({layout:'carousel',showYear:false,titleSize:42});
  assert.deepEqual({...input,...device},{...input,layout:'carousel',showYear:false,titleSize:24});
  assert.deepEqual(cleanHome({layout:'unsupported',showTitle:'yes'}),{});
});

test('The ribbon owns the library paintbrush and settings retain filters and diagnostics',()=>{
  const actions=fs.readFileSync('src/components/LibrarySettingsMenu.jsx','utf8');
  assert.doesNotMatch(actions,/onAppearance/);
  assert.match(actions,/onFilter/);
  assert.match(actions,/onDiagnostics/);
  const app=fs.readFileSync('src/App.jsx','utf8');
  assert.match(app,/homestead-library-studio/);
  for (const library of ['movies','tv','books']) {
    assert.ok(app.includes('useLibraryStudio(studioOptions, "'+library+'"'));
  }
});

test('Home pin display survives a device roundtrip and drops unknown targets', async () => {
  const {cleanHome} = await import('../src/utils/home-studio.js');
  const device = cleanHome({pinLayout:'compact',homePins:['tv','tv','unknown','movies']});
  assert.deepEqual(device, {pinLayout:'compact',homePins:['tv','movies']});
  assert.deepEqual(cleanHome(JSON.parse(JSON.stringify(device))),device);
  assert.deepEqual(cleanHome({pinLayout:'standard'}), {pinLayout:'standard'});
  assert.deepEqual(cleanHome({pinLayout:'unknown'}), {});
});
