const {parentPort,workerData:{dataDir}} = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const {gzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');
const {createLiveIndex} = require('../../live-index.cjs');
const {filterIndexWithPolicy} = require('./next-version.cjs');

const { revision, trackFiles } = require('./file-revision.cjs');
let job, index, builder, snapshot;
function readJsonFile(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT' && path.basename(file)==='media-index.json') throw error;
    return fallback;
  }
}
const source = path.join(dataDir,'media-index.json');
const matches = path.join(dataDir,'metadata-matches.json');
function prepare() {
  const version = JSON.stringify([revision(source), revision(matches), job.setup]);
  // Retain validators and input stamps only. Never serve a cached body.
  if (!snapshot || snapshot.version !== version || Date.now() >= snapshot.until ||
      !snapshot.files.unchanged()) {
    snapshot = { version, files: trackFiles(), until: Date.now() + 300000, tags: new Map() };
    builder = createLiveIndex({dataDir,fs:snapshot.files.io,readJsonFile,readSetupConfig:()=>job.setup,
      readMetadataMatches:()=> {
        if (!fs.existsSync(matches)) return {};
        // Book recovery uses only canonical localId and timestamps.
        const saved = JSON.parse(fs.readFileSync(matches,'utf8'));
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw Error('Invalid metadata');
        return saved;
      }});
  }
  if (!job.validator || !snapshot.keys || !snapshot.tags.has(job.validator)) {
    index = builder.buildLiveMediaIndex();
    snapshot.keys = Object.keys(index.libraries);
  }
}
parentPort.on('message', message => {
  try {
    if (!message.policy) {
      job = message;
      prepare();
      parentPort.postMessage({keys:snapshot.keys});
      return;
    }
    if (message.cancelled) return parentPort.postMessage({cancelled:true});
    // The main thread always resolves the session and access policy again.
    const scope = JSON.stringify([job.mobile, message.policy]);
    if (!index && job.conditional && snapshot.tags.get(job.validator) === scope) {
      return parentPort.postMessage({tag:job.validator, unchanged:true, revalidated:true});
    }
    index ||= builder.buildLiveMediaIndex();
    const filtered = filterIndexWithPolicy(index,job.setup,message.policy);
    index = null;
    if (job.conditional) delete filtered.liveProfilesAt;
    const delta = job.mobile ? require('./mobile-index.cjs').mobileIndex(filtered, job.known) : null;
    const body = delta?.body ?? JSON.stringify(filtered);
    const tag = delta ? delta.tag : job.conditional ? 'W/"hs1-'+createHash('sha256').update(body).digest('base64url')+'"' : null;
    if (tag) {
      if (snapshot.tags.size >= 8) snapshot.tags.clear();
      snapshot.tags.set(tag, scope);
    }
    if (tag && tag === job.validator) return parentPort.postMessage({tag,unchanged:true});
    const gzip = job.gzip && body.length >= 1024;
    const bytes = gzip ? gzipSync(body,{level:1}) : Buffer.from(body);
    parentPort.postMessage({tag,gzip,bytes,mobile:job.mobile},bytes.byteLength === bytes.buffer.byteLength ? [bytes.buffer] : []);
  } catch { parentPort.postMessage({failed:true}); }
  finally { if (message.policy) { job = null; index = null; } }
});
