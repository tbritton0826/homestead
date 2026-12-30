const {parentPort,workerData:{dataDir}} = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const {gzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');
const {createLiveIndex} = require('../../live-index.cjs');
const {filterIndexWithPolicy} = require('./next-version.cjs');

let job, index, builder, revision;
function readJsonFile(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT' && path.basename(file)==='media-index.json') throw error;
    return fallback;
  }
}
function stamp(file) {
  const stat = fs.statSync(file,{throwIfNoEntry:false});
  return stat && [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs];
}
const source = path.join(dataDir,'media-index.json');
const matches = path.join(dataDir,'metadata-matches.json');
function build() {
  // Invalidate the scanner's 30s book cache on a rescan or metadata/config change.
  const version = JSON.stringify([stamp(source),stamp(matches),job.setup]);
  if (revision !== version) {
    builder = createLiveIndex({dataDir,readJsonFile,readSetupConfig:()=>job.setup,
      readMetadataMatches:()=> {
        if (!fs.existsSync(matches)) return {};
        // Book recovery uses only canonical localId and timestamps.
        const saved = JSON.parse(fs.readFileSync(matches,'utf8'));
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw Error('Invalid metadata');
        return saved;
      }});
    revision = version;
  }
  return builder.buildLiveMediaIndex();
}
parentPort.on('message', message => {
  try {
    if (!message.policy) {
      job = message;
      index = build();
      parentPort.postMessage({keys:Object.keys(index.libraries)});
      return;
    }
    if (message.cancelled) return parentPort.postMessage({cancelled:true});
    const filtered = filterIndexWithPolicy(index,job.setup,message.policy);
    index = null;
    if (job.conditional) delete filtered.liveProfilesAt;
    const delta = job.mobile ? require('./mobile-index.cjs').mobileIndex(filtered, job.known) : null;
    const body = delta?.body ?? JSON.stringify(filtered);
    const tag = delta ? delta.tag : job.conditional ? 'W/"hs1-'+createHash('sha256').update(body).digest('base64url')+'"' : null;
    if (tag && tag === job.validator) return parentPort.postMessage({tag,unchanged:true});
    const gzip = job.gzip && body.length >= 1024;
    const bytes = gzip ? gzipSync(body,{level:1}) : Buffer.from(body);
    parentPort.postMessage({tag,gzip,bytes,mobile:job.mobile},bytes.byteLength === bytes.buffer.byteLength ? [bytes.buffer] : []);
  } catch { parentPort.postMessage({failed:true}); }
  finally { if (message.policy) { job = null; index = null; } }
});
