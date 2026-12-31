const {createHash} = require('node:crypto');
const {gzipSync} = require('node:zlib');
const {revision} = require('./file-revision.cjs');

// One serialized snapshot. The editable objects returned by readMetadataMatches
// are never shared with writers or other requests.
function metadataResponse(file, read, stats) {
  let cached;
  return (req, res) => {
    res.set('Cache-Control','private, no-store');
    res.vary('Accept-Encoding');
    try {
      const version = revision(file);
      if (!cached || cached.version !== version) {
        cached = null;
        const matches = read();
        const bytes = Buffer.from(JSON.stringify({ok:true,matches,stats:stats(matches),file}));
        const hash = createHash('sha256').update(bytes).digest('base64url');
        cached = {version, bytes, hash};
      }
      const user = req.homesteadAccess?.user;
      const scope = JSON.stringify([user?.id, user?.role, user?.allowedLibraries]);
      const tag = 'W/"hsm1-' + createHash('sha256').update(scope).update(cached.hash).digest('base64url') + '"';
      res.set('ETag',tag);
      if (req.headers['if-none-match'] === tag) return res.status(304).end();
      let body = cached.bytes;
      if (body.length > 1024 && req.acceptsEncodings('gzip')) {
        cached.gzip ||= gzipSync(body,{level:1});
        body = cached.gzip;
        res.set('Content-Encoding','gzip');
      }
      res.type('application/json').set('Content-Length',String(body.length)).end(body);
    } catch {
      cached = null;
      res.status(503).json({ok:false,message:'Saved metadata matches are temporarily unavailable.'});
    }
  };
}
module.exports = { metadataResponse };
