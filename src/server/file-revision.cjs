const fs = require('node:fs');

// Include replacement, permission and same-size edits, not just mtime.
function revision(file) {
  const s = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  return s ? [s.dev,s.ino,s.mode,s.size,s.mtimeNs,s.ctimeNs].join(':') : 'missing';
}

// Observe exactly the paths consulted while building the live overlay,
// including missing covers, directory listings and external metadata files.
function trackFiles() {
  const files = new Map();
  let reliable = true;
  function observe(file) {
    if (!reliable || files.has(file)) return;
    if (files.size >= 100000) { reliable = false; return; }
    try { files.set(file, revision(file)); }
    catch { reliable = false; }
  }
  const wrap = fn => (file, ...args) => {
    observe(file);
    return fn(file, ...args);
  };
  const io = {
    existsSync: wrap(fs.existsSync), statSync: wrap(fs.statSync),
    readFileSync: wrap(fs.readFileSync), readdirSync: wrap(fs.readdirSync),
    realpathSync: wrap(fs.realpathSync)
  };
  io.realpathSync.native = wrap(fs.realpathSync.native);
  function unchanged() {
    if (!reliable) return false;
    try {
      for (const [file, before] of files) if (revision(file) !== before) return false;
      return true;
    } catch { return false; }
  }
  return { io, unchanged };
}
module.exports = { revision, trackFiles };
