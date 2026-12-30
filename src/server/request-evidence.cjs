const fs = require('node:fs');
const { Worker, parentPort, workerData } = require('node:worker_threads');
const { videoFiles, findCandidate } = require('./request-lifecycle.cjs');

function read(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

// Parse the large indexes off the HTTP thread. Only send video identities
// and playable paths back, never unrelated profiles or artwork.
function project(indexFile, matchFile) {
  const { libraries = {} } = read(indexFile);
  function identity(item = {}) {
    const { id, localId, libraryKey, tmdbId, year, name, title, displayTitle, folderName,
      path, filePath, folderPath, sourcePath, fileName, filename, aliases } = item;
    return { id, localId, libraryKey, tmdbId, year, name, title, displayTitle, folderName,
      path, filePath, folderPath, sourcePath, fileName, filename, aliases };
  }
  function metadata(m) {
    if (!m) return;
    const { title, name, sortTitle, aliases, tmdbId, year, source, providerId, aliasOf, localId, manualOverride, matchLocked, libraryType } = m;
    return { title, name, sortTitle, aliases, tmdbId, year, source, providerId, aliasOf, localId, manualOverride, matchLocked, libraryType };
  }
  const items = {};
  for (const library of ['movies','tv']) {
    items[library] = Object.values(libraries[library] || {}).map(item => ({
      ...identity(item), metadata: metadata(item.metadata), metadataMatch: metadata(item.metadataMatch),
      originalItem: item.originalItem && { ...identity(item.originalItem), metadata: metadata(item.originalItem.metadata) },
      paths: videoFiles(item)
    }));
  }
  const matches = {};
  for (const [key, value] of Object.entries(read(matchFile))) {
    if (/^(movies|tv):/.test(key) && value) matches[key] = metadata(value);
  }
  return { items, matches };
}

if (workerData?.requestProjection && require.main === module) {
  parentPort.postMessage(project(...workerData.requestProjection));
}

function load(files) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { requestProjection: files } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Index worker exited before returning evidence: ' + code)));
  });
}

async function version(file) {
  try {
    const stat = await fs.promises.stat(file);
    return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs];
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function createRequestEvidence(files, compact, resolveMatch) {
  let cached, pending;
  async function snapshot() {
    const stamp = JSON.stringify(await Promise.all(files.map(version)));
    if (cached?.stamp === stamp) return cached;
    if (pending) {
      await pending;
      return snapshot();
    }
    pending = (async () => {
      const { items, matches } = await load(files);
      const records = compact(matches);
      for (const [library, rows] of Object.entries(items)) {
        for (let i = 0; i < rows.length; i++) {
          const item = rows[i];
          item.metadataMatch = resolveMatch(records, library, item) || item.metadataMatch;
          if (i % 32 === 31) await new Promise(resolve => setImmediate(resolve));
        }
      }
      return { stamp, items, verified: new WeakMap() };
    })();
    try { cached = await pending; return cached; }
    finally { pending = null; }
  }

  // Bound disk concurrency across all clients. Reuse positive checks briefly
  // and invalidate immediately when either index changes.
  const queue = [];
  let active = 0;
  function verify(item, verified) {
    const old = verified.get(item);
    if (old && old.until > Date.now()) return old.promise;
    const entry = { until: Infinity };
    entry.promise = new Promise(resolve => {
      async function run() {
        active++;
        let fileCount = 0;
        for (const file of item.paths) {
          try { if ((await fs.promises.stat(file)).isFile()) fileCount++; } catch {}
        }
        entry.until = Date.now() + (fileCount ? 300000 : 10000);
        resolve(fileCount ? { id:item.id, title:item.name || item.title, fileCount } : null);
        active--;
        queue.shift()?.();
      }
      if (active < 8) run(); else queue.push(run);
    });
    verified.set(item, entry);
    return entry.promise;
  }
  return async function prepare(filter) {
    const { items, verified } = await snapshot();
    const { libraries } = filter({ libraries: items });
    // Build only from this caller's permitted libraries. Never share a
    // user's filtered results, even for concurrent requests.
    const candidates = new Map();
    return row => {
      const { library, tmdbId } = row;
      if (!candidates.has(library)) {
        const all = Object.values(libraries[library] || {});
        const ids = new Map(), untagged = [];
        for (const item of all) {
          const m = item.metadataMatch || item.metadata || {};
          const id = m.tmdbId || item.tmdbId || (m.source === "tmdb" ? m.providerId : "");
          if (!id) untagged.push(item);
          else {
            const key = String(id);
            if (!ids.has(key)) ids.set(key, []);
            ids.get(key).push(item);
          }
        }
        candidates.set(library, { all, ids, untagged });
      }
      const { all, ids, untagged } = candidates.get(library);
      const pool = tmdbId ? untagged.concat(ids.get(String(tmdbId)) || []) : all;
      const item = findCandidate(row, pool);
      return item ? verify(item, verified) : null;
    };
  };
}

module.exports = { createRequestEvidence };
