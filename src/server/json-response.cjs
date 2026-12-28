const { promisify } = require('node:util');
const { gzip } = require('node:zlib');
const { createHash } = require('node:crypto');
const compress = promisify(gzip);

// Serialize the already-authorized response only. Never share user-filtered data.
async function sendIndexJson(req, res, data) {
  // Opt-in clients keep the decoded index only for the current session.
  // Calculate after access filtering. Ignore only the per-request wall clock.
  const conditional = req.headers?.['x-homestead-index'] === '1';
  const body = JSON.stringify(conditional ? { ...data, liveProfilesAt: undefined } : data);
  res.vary('X-Homestead-Index');
  res.setHeader('Cache-Control', 'private, no-store');
  res.vary('Accept-Encoding');
  res.type('application/json');
  if (conditional) {
    const tag = 'W/"hs1-' + createHash('sha256').update(body).digest('base64url') + '"';
    res.setHeader('ETag', tag);
    if (req.headers['if-none-match'] === tag) return res.status(304).end();
  }
  if (body.length >= 1024 && req.acceptsEncodings('gzip')) {
    const compressed = await compress(body, { level: 1 });
    res.setHeader('Content-Encoding', 'gzip');
    return res.send(compressed);
  }
  return res.send(body);
}

module.exports = { sendIndexJson };
