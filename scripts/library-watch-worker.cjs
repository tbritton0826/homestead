const fs = require("fs");
const path = require("path");

const guard = require("../src/server/download-guard.cjs");
const state = {
  downloads: { roots: [], watchers: new Map(), snapshot: new Map() },
  movies: { roots: [], watchers: new Map(), snapshot: new Map() },
  tv: { roots: [], watchers: new Map(), snapshot: new Map() },
};

// Artwork, metadata, and temporary sidecars are often written by scanners and
// media managers. Treating those writes as media changes creates a scan loop.
const MEDIA_PATTERN = /\.(mp4|m4v|mov|mkv|avi|webm)$/i;
const SIDECAR_PATTERN = /\.(?:jpe?g|png|webp|avif|gif|json|nfo|xml|srt|ass|sub|idx|tmp|part)$/i;

const temporary = name => /^(?:\._|\.~|~\$)/.test(name);

function suspicious(name) {
  return guard.blockedName(name) || guard.archive.test(name);
}

function send(message) {
  if (process.connected) process.send(message);
}


// Serialize reconciliation and event batches so a slow poll cannot overwrite
// newer observations. A new directory may already contain a complete season.
const FALLBACK_MS = 60 * 60 * 1000;
const MAX_WATCHERS = 50000;
function enqueue(library, task) {
  const target = state[library];
  target.queue = (target.queue || Promise.resolve()).then(task).catch(error =>
    send({ type: "error", library, message: error.message }));
}

function queuePath(library, name) {
  const target = state[library];
  target.pending.add(name);
  clearTimeout(target.timer);
  target.timer = setTimeout(() => {
    const paths = [...target.pending];
    const roots = target.roots;
    target.pending.clear();
    enqueue(library, () => roots === target.roots && reconcile(library, paths, "filesystem"));
  }, 750);
}

function watch(library, folder) {
  const target = state[library];
  if (target.watchers.has(folder) || target.watchers.size >= MAX_WATCHERS) return;
  try {
    const watcher = fs.watch(folder, { persistent: false }, (event, filename) => {
      const name = String(filename || "");
      // Windows may repeatedly report the deleted watch itself by absolute path.
      if (path.isAbsolute(name)) {
        watcher.close();
        target.watchers.delete(folder);
        queuePath(library, folder);
        return;
      }
      if (SIDECAR_PATTERN.test(name) || temporary(name)) return;
      if (!name || event === "rename" || suspicious(name) || MEDIA_PATTERN.test(name))
        queuePath(library, name ? path.join(folder, name) : folder);
    });
    watcher.on("error", error => {
      watcher.close();
      if (target.watchers.get(folder) === watcher) {
        target.watchers.delete(folder);
        if (error.code === "EPERM" || error.code === "ENOENT") queuePath(library, folder);
      }
      send({ type: "warning", library, message: error.message });
    });
    target.watchers.set(folder, watcher);
  } catch (error) {
    if (!target.warned) send({ type: "warning", library, message: error.message });
    target.warned = true;
  }
}

async function reconcile(library, paths, source) {
  const target = state[library];
  const started = Date.now();
  const alerts = [];
  const full = source !== "filesystem";
  const titles = new Set();
  let changed = 0, first = "";
  function record(file) {
    const base = target.roots.find(dir => file.startsWith(dir + path.sep));
    if (base) {
      const parts = path.relative(base, file).split(path.sep);
      if (parts.length > 1) titles.add(parts[0]);
    }
    changed++;
    first ||= path.basename(file).replace(/[\x00-\x1f]/g, " ");
  }
  for (const root of paths) {
    const found = new Map(), directories = new Set();
    const pending = [root];
    let incomplete = false;
    while (pending.length) {
      const current = pending.pop();
      try {
        let stat = await fs.promises.lstat(current);
        if (stat.isSymbolicLink()) {
          if (!target.roots.includes(current) && !MEDIA_PATTERN.test(current)) continue;
          stat = await fs.promises.stat(current);
          if (stat.isDirectory() && !target.roots.includes(current)) continue;
        }
        if (stat.isDirectory()) {
          directories.add(current);
          watch(library, current);
          for (const entry of await fs.promises.readdir(current, { withFileTypes: true })) {
            if (entry.name === ".homestead-bin") continue;
            if (entry.isDirectory() || suspicious(entry.name) || (!temporary(entry.name) && MEDIA_PATTERN.test(entry.name)))
              pending.push(path.join(current, entry.name));
          }
        } else if (stat.isFile() && suspicious(current)) {
          const signature = stat.size + ":" + stat.mtimeMs;
          const reason = await guard.inspect(current, stat.size);
          const base = target.roots.find(dir => current.startsWith(dir + path.sep));
          if (reason && (library !== "downloads" || reason !== "Archive in video library")) {
            alerts.push(guard.alertFor(library, path.relative(base || root, current) || path.basename(current), signature, reason));
          }
        } else if (stat.isFile() && MEDIA_PATTERN.test(current)) {
          const signature = stat.size + ":" + stat.mtimeMs;
          const changedVideo = target.snapshot.get(current) !== signature;
          if (changedVideo && (library === "downloads" || source !== "startup") && await guard.executableHeader(current)) {
            const base = target.roots.find(dir => current.startsWith(dir + path.sep));
            alerts.push(guard.alertFor(library, path.relative(base || root, current) || path.basename(current),
              signature, "Windows executable header in a video file"));
            continue;
          }
          found.set(current, signature);
        }
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes(error.code) || target.roots.includes(current))
          incomplete = true;
      }
    }
    // A single file normally needs only a map lookup. Removed directories
    // also invalidate their descendants and any stale watcher handles.
    if (!incomplete) {
      const prefix = root.endsWith(path.sep) ? root : root + path.sep;
      const subtree = full || directories.size || target.directories.has(root);
      const inside = key => key === root || key.startsWith(prefix);
      for (const file of subtree ? target.snapshot.keys() : [root]) {
        if (inside(file) && !found.has(file) && target.snapshot.delete(file)) record(file);
      }
      if (subtree) for (const dir of target.directories) {
        if (inside(dir) && !directories.has(dir)) {
          target.directories.delete(dir);
          target.watchers.get(dir)?.close();
          target.watchers.delete(dir);
        }
      }
    }
    for (const dir of directories) target.directories.add(dir);
    for (const [file, signature] of found) {
      if (target.snapshot.get(file) !== signature) record(file);
      target.snapshot.set(file, signature);
    }
  }
  if (alerts.length) send({ type: "download-alerts", library, alerts });
  const status = { type: "status", library, watchedDirectoryCount: target.watchers.size,
    directoryCount: target.directories.size, snapshotItems: target.snapshot.size,
    state: target.watchers.size < target.directories.size ? "partial" : "watching",
    source, durationMs: Date.now() - started, fallbackMs: FALLBACK_MS };
  if (library !== "downloads" && changed && source !== "startup") {
    status.lastReason = source + ": " + changed + " media changes, first: " + first;
    send({ type: "change", library, titles: [...titles], reason: status.lastReason });
  }
  send(status);
}

process.on("message", (message = {}) => {
  if (message.type !== "configure") return;
  for (const library of Object.keys(state)) enqueue(library, async () => {
    const target = state[library];
    const roots = [...new Set((message[library] || []).filter(Boolean).map(r => path.resolve(r)))];
    if (target.pending && JSON.stringify(roots) === JSON.stringify(target.roots)) return;
    clearTimeout(target.timer);
    for (const watcher of target.watchers.values()) watcher.close();
    target.watchers.clear();
    target.snapshot.clear();
    target.roots = roots;
    target.pending = new Set();
    target.directories = new Set();
    await reconcile(library, roots, "startup");
  });
});

// An Unraid share and its disk mounts can deliver different filesystem
// notifications. Check only root directory entries, never walk known movies.
const MOVIE_ROOT_CHECK_MS = 60000;
let rootCheckPending = false;
setInterval(() => {
  const target = state.movies;
  if (rootCheckPending || !target.roots.length) return;
  rootCheckPending = true;
  enqueue("movies", async () => {
    try {
      const additions = [];
      for (const root of target.roots) {
        try {
          const entries = await fs.promises.readdir(root, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isDirectory() || temporary(entry.name)) continue;
            const folder = path.join(root, entry.name);
            if (!target.directories.has(folder)) additions.push(folder);
          }
        } catch (error) {
          if (error.code !== "ENOENT") send({type:"warning", library:"movies", message:error.message});
        }
      }
      if (additions.length) await reconcile("movies", additions, "root-check");
    } finally { rootCheckPending = false; }
  });
}, MOVIE_ROOT_CHECK_MS).unref();

setInterval(() => {
  for (const library of Object.keys(state))
    enqueue(library, () => reconcile(library, state[library].roots, "fallback"));
}, FALLBACK_MS).unref();

process.on("disconnect", () => process.exit(0));
send({ type: "ready" });
