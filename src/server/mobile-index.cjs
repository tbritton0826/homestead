const { createHash } = require('node:crypto');
const digest = value => createHash('sha256').update(value).digest('base64url');

// Only operate on the current request's authorized libraries. No server-side
// client cache or prior permission decisions are carried across requests.
function mobileIndex(filtered, known = '') {
  const have = new Set(known.split(',').slice(0, 96));
  const versions = Object.create(null);
  const changed = [];
  for (const [name, rows] of Object.entries(filtered.libraries)) {
    const json = JSON.stringify(rows, project);
    const version = digest(JSON.stringify(name) + json);
    versions[name] = version;
    if (!have.has(version)) changed.push(JSON.stringify(name) + ':' + json);
  }
  const manifest = JSON.stringify(versions);
  return {
    tag: 'W/"hs1-mobile-' + digest(manifest) + '"',
    body: '{"versions":' + manifest + ',"libraries":{' + changed.join(',') + '}}'
  };
}

const unused = new Set(['parsed', 'metadataCandidates', 'metadataFieldSources',
    'lastScannedAt', 'modifiedAt', 'sourcePaths']);
function project(key, value) {
  if (unused.has(key) && (this.sourcePath || this.folderPath || this.files || this.path)) return undefined;
  return value;
}
module.exports = { mobileIndex, project };
