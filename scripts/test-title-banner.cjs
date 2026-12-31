const test = require("node:test");
const assert = require("node:assert/strict");
const modulePromise = import("../src/utils/title-banner.js");

test("banner preference follows the title across entry points and separates accounts and libraries", async () => {
  const {bannerKey} = await modulePromise;
  const movie = {id:"123"};
  const key = bannerKey("me","movie",movie);
  assert.equal(key, bannerKey("me","movie",{...movie,localId:"alternate"}));
  assert.notEqual(key, bannerKey("me","tv",movie));
  assert.notEqual(key, bannerKey("you","movie",movie));
  assert.equal(null, bannerKey(null,"movie",movie));
});

test("select indexed media, never substitute the main feature for missing media", async () => {
  const {bannerSource} = await modulePromise;
  const item = {files:[{path:"/media/Film/movie.mp4"},{path:"/media/Film/song.mp3"}]};
  assert.equal(bannerSource(item,"theme"),"");
  assert.equal(bannerSource(item,"trailer"),"");
  item.theme = "/media/Film/theme.mp3";
  item.trailer = "/media/Film/trailer.mp4";
  assert.equal(bannerSource(item,"theme"),item.theme);
  assert.equal(bannerSource(item,"trailer"),item.trailer);
  assert.equal(bannerSource({theme:"//outside/theme.mp3"},"theme"),"");
  assert.equal(bannerSource({files:[{path:"/library/My Film - Trailer.mp4"}]},"trailer"),"/api/file?path=%2Flibrary%2FMy%20Film%20-%20Trailer.mp4");
});
