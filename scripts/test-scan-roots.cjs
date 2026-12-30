const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "scan-roots-"));
const index = () => fs.readFileSync(path.join(root, "media-index.json"), "utf8");
try {
  const legacy = ["movies-disk1", "movies-disk2"].map(name => path.join(root, name));
  legacy.forEach(dir => fs.mkdirSync(dir));
  fs.writeFileSync(path.join(root, "setup-config.json"), JSON.stringify({
    folderMappings: { movies: legacy, tvshows: [path.join(root, "tv-disk2")] }
  }));
  for (const id of ["movies", "tv"]) {
    const scan = (...args) => execFileSync(process.execPath,
      [require.resolve("./scanners/scan-media.cjs"), "--library", id, ...args],
      { stdio: "pipe", env: { ...process.env, MEDIA_ROOT: root, HOMESTEAD_DATA_DIR: root } });
    const items = () => Object.values(JSON.parse(index()).libraries[id]);
    scan();
    assert.equal(items().length, 0);
    const dir = path.join(root, id, "Example");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "Example S01E01.mkv"), "fixture");
    scan();
    assert.equal(items().length, 1);
    const added = items()[0].addedAt;
    assert.ok(added);
    scan();
    assert.equal(items()[0].addedAt, added);
    const batch = title => "--watch-titles=" + Buffer.from(JSON.stringify([title])).toString("base64url");
    const untouched = items()[0];
    const sibling = path.join(root, id, "Another, Title");
    fs.mkdirSync(sibling);
    fs.writeFileSync(path.join(sibling, "Other.mkv"), "fixture");
    scan(batch("Another, Title"));
    assert.equal(items().length, 2);
    assert.deepEqual(items().find(item => item.id === untouched.id), untouched);
    fs.renameSync(sibling, path.join(root, id + "-removed"));
    scan(batch("Another, Title"));
    assert.deepEqual(items(), [untouched]);
    assert.throws(() => scan(batch("../invalid")), /Invalid watcher folder/);
    const before = index();
    assert.throws(() => scan("--folder", legacy[0]), /Previous index preserved/);
    fs.renameSync(dir, path.join(root, id + "-offline"));
    assert.throws(() => scan(), /Previous index preserved/);
    assert.equal(index(), before);
    scan("--allow-empty");
    assert.equal(items().length, 0);
  }
  console.log("Movie and TV scan safeguards passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
