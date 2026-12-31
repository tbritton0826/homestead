const test = require("node:test");
const assert = require("node:assert/strict");
const { guard } = require("../src/server/request-history.cjs");

function fixture() {
  const own = { tmdbId: 775, requestedByUserId: "me" };
  const history = { movies: [own, { ...own, requestedByUserId: "other" }, { tmdbId: 9 }], tv: [own] };
  const state = { history, user: { id: "me" }, info: {}, status: "discovery", saves: 0, next: 0 };
  const handler = guard({
    access: { accessContext: () => state, canAccessLibrary: () => true },
    readRequests: () => structuredClone(state.history),
    reader: { json: async (key, ttl) => {
      assert.equal(ttl, 0);
      if (state.offline) throw Error();
      return { id: 775, mediaInfo: state.info };
    } },
    reconcile: async () => ({ status: state.status }),
    save(data) { state.saves++; state.history = data; },
  });
  state.run = async (action = "remove", mediaType = "movie") => {
    const req = { body: { mediaType, tmdbId: 775, retry: true } };
    const res = { status(code) { this.code = code; return this; }, json() {}, once(_, fn) { state.close = fn; } };
    await handler(action)(req, res, () => { assert.ok(req.historyRetry); state.next++; });
    return res.code || 200;
  };
  return state;
}

test("remove only the caller's matching movie", async () => {
  const f = fixture();
  const other = f.history.movies.slice(1);
  assert.equal(await f.run(), 200);
  assert.deepEqual(f.history.movies, other);
  assert.equal(f.history.tv.length, 1);
  assert.equal(await f.run(), 404);
  assert.equal(f.saves, 1);
});
test("retry keeps history until accepted and serializes double clicks", async () => {
  const f = fixture();
  assert.equal(await f.run("movie"), 200);
  assert.equal(await f.run("movie"), 409);
  assert.equal(f.next, 1);
  assert.equal(f.saves, 0);
  f.close();
  assert.equal(await f.run("remove", "tv"), 200);
  assert.equal(f.history.movies.length, 3);
});
test("fail closed for offline, active, owned, read-only and foreign requests", async () => {
  for (const config of [{offline:true},{info:{requests:[{}]}},{info:{downloadStatus:[{}]}},
    {status:"available"},{status:"pending"},{user:{id:"me",readOnly:true}},{user:{id:"stranger"}}]) {
    const f = Object.assign(fixture(),config);
    for (const action of ["remove","movie"]) assert.ok(await f.run(action) >= 400);
    assert.equal(f.saves + f.next, 0);
  }
});
