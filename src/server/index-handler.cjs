const { Worker } = require('node:worker_threads');

// Keep the HTTP event loop available for session checks, streams and uploads.
// One worker bounds peak memory. Only validators and file stamps survive conditional requests.
function createIndexHandler({dataDir, readSetupConfig, policy}) {
  let worker, idle, pending = 0, tail = Promise.resolve();
  function render(req, res) {
    if (res.destroyed) return;
    clearTimeout(idle);
    const setup = readSetupConfig() || {};
    const current = worker ||= new Worker(require.resolve('./index-worker.cjs'), {workerData: {dataDir}});
    current.ref();
    return new Promise((resolve, reject) => {
      const deadline = setTimeout(() => fail(new Error('Media index timed out')), 120000);
      function finish() {
        clearTimeout(deadline);
        current.off('message', receive);
        current.off('error', fail);
        current.off('exit', exited);
        current.unref();
      }
      function fail(error) {
        finish();
        worker = null;
        current.terminate().catch(() => {});
        reject(error);
      }
      function exited(code) { fail(new Error('Media worker exited: ' + code)); }
      function receive(data) {
        try {
          if (data.keys) {
            current.postMessage({policy:policy(req, data.keys), cancelled:res.destroyed});
            return;
          }
          if (data.failed) return fail(new Error('Index preparation failed'));
          if (!res.destroyed && !data.cancelled) {
            res.set('Cache-Control','private, no-store');
            res.vary('Accept-Encoding');
            res.vary('X-Homestead-Index');
            res.vary('X-Homestead-Page');
            if (data.expired) res.sendStatus(409);
            else {
              res.vary('X-Homestead-Libraries');
              if (data.mobile) res.set('X-Homestead-Index','2');
              res.type('application/json');
              if (data.revalidated) res.set('Server-Timing','index;desc="Revalidated"');
              if (data.tag) res.set('ETag',data.tag);
              if (data.unchanged) res.status(304).end();
              else {
                if (data.gzip) res.set('Content-Encoding','gzip');
                res.set('Content-Length',String(data.bytes.byteLength));
                res.end(data.bytes);
              }
            }
          }
          finish();
          idle = setTimeout(() => {
            if (worker === current) { worker = null; current.terminate().catch(() => {}); }
          }, 300000).unref();
          resolve();
        } catch (error) { fail(error); }
      }
      current.on('message',receive).once('error',fail).once('exit',exited);
      try {
        current.postMessage({setup:{folderMappings:setup.folderMappings,mediaRoot:setup.mediaRoot},
          page:req.headers['x-homestead-page'] || '',
          mobile:req.headers['x-homestead-index']==='2',
          known:req.headers['x-homestead-libraries'] || '',
          conditional:['1','2'].includes(req.headers['x-homestead-index']), validator:req.headers['if-none-match'],
          gzip:Boolean(req.acceptsEncodings('gzip'))});
      } catch (error) { fail(error); }
    });
  }
  return function serveIndex(req,res) {
    if (pending >= 8) return res.set('Retry-After','3').sendStatus(503);
    pending++;
    tail = tail.then(() => render(req,res)).catch(error => {
      console.warn('Index unavailable:',error.message);
      if (!res.destroyed && !res.headersSent) res.sendStatus(error.status === 401 ? 401 : 503);
    }).finally(() => { pending--; });
    return tail;
  };
}
module.exports = { createIndexHandler };
