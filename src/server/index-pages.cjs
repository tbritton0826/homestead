const {createHash} = require('node:crypto');
const {gzipSync} = require('node:zlib');
const {project} = require('./mobile-index.cjs');
const digest = value => createHash('sha256').update(value).digest('base64url');
const capacity = 48 * 1024 * 1024;

// A worker snapshot holds only compressed, authorized pages. A single large
// title stays atomic so its files and playback paths cannot drift apart.
function paginate(filtered, mobile) {
  const {libraries, ...root} = filtered;
  const descriptors = Object.create(null);
  const pages = new Map();
  let size = 0;
  for (const [name, rows] of Object.entries(libraries)) {
    if (!rows || typeof rows !== 'object') return null;
    const ids = [];
    let chunk = [], bytes = 0;
    function flush() {
      if (!chunk.length) return true;
      const json = '{' + chunk.join(',') + '}';
      const id = digest(json);
      if (!pages.has(id)) {
        const compressed = gzipSync(json, {level:1});
        size += compressed.length;
        if (size > capacity) return false;
        pages.set(id, compressed);
      }
      ids.push(id);
      chunk = []; bytes = 0;
      return true;
    }
    for (const key of Object.keys(rows)) {
      const entry = JSON.stringify(key) + ':' + JSON.stringify(rows[key], mobile ? project : undefined);
      const length = Buffer.byteLength(entry);
      if (chunk.length && (chunk.length >= 120 || bytes + length > 1024 * 1024) && !flush()) return null;
      chunk.push(entry); bytes += length + 1;
    }
    if (!flush()) return null;
    const array = Array.isArray(rows);
    descriptors[name] = {array, ids, version:digest(JSON.stringify([name,array,ids]))};
  }
  const aliases = [];
  for (const name of ['personal','performers','celebrities']) {
    if (root[name] === libraries[name]) { aliases.push(name); delete root[name]; }
  }
  const body = JSON.stringify({indexPages:1, descriptors, ...(mobile ? {} : {root,aliases})});
  return {pages, size, body, tag:'W/"hs1-pages-' + digest(body) + '"'};
}
module.exports = {paginate, capacity};
