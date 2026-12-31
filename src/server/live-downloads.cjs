'use strict';

// Read the client's actual percentage. Seerr and Arr report different queue snapshots.
function createLiveDownloads(settings, integrationFor, arr, request = fetch) {
  const cache = new Map();
  let session;
  function shared(key, ttl, read) {
    const prior = cache.get(key);
    if (prior && Date.now() < prior.until) return prior.value;
    const item = { until: Infinity };
    item.value = Promise.resolve().then(read).catch(() => null).finally(() => { item.until = Date.now() + ttl; });
    cache.set(key, item);
    return item.value;
  }
  async function torrents() {
    const cfg = settings('deluge') || {};
    const base = String(cfg.url || cfg.baseUrl || '').replace(/\/+$/, '');
    if (cfg.enabled === false || !base || !cfg.password) return null;
    async function rpc(method, params, cookie) {
      const response = await request(base + '/json', {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(1800),
        headers:{ 'Content-Type':'application/json', ...(cookie ? {Cookie:cookie} : {}) },
        body:JSON.stringify({method, params, id:1})
      });
      if (!response.ok) throw Error();
      const body = await response.json();
      if (body.error) throw Error();
      return { result:body.result, cookie:response.headers.get('set-cookie')?.split(';')[0] };
    }
    try {
      if (!session || session.base !== base || session.password !== cfg.password) {
        const auth = await rpc('auth.login',[cfg.password]);
        if (auth.result !== true || !auth.cookie) throw Error();
        session = {base,password:cfg.password,cookie:auth.cookie};
      }
      const data = await rpc('core.get_torrents_status',[{},['progress','download_payload_rate','eta','state']],session.cookie);
      if (!data.result) throw Error();
      return new Map(Object.entries(data.result).map(([hash,t]) => [hash.toLowerCase(),t]));
    } catch { session = null; return null; }
  }
  function live() { return shared('client',1200,torrents); }
  function byHash(map, hash) {
    const t = map?.get(String(hash || '').toLowerCase());
    if (!t || !Number.isFinite(t.progress) || t.progress < 0 || t.progress > 100) return null;
    return { percent:t.progress, downloadSpeed:t.download_payload_rate || 0,
      eta:t.eta > 0 ? Math.ceil(t.eta)+'s' : '', progressSource:'Deluge' };
  }
  async function update(row) {
    if (!['movies','tv'].includes(row.library) || !['downloading','requested','pending','importing'].includes(row.status)) return row;
    const queues = shared(row.library,2200,async () => {
      const cfg = integrationFor(row.library);
      if (!cfg?.apiKey || !cfg?.baseUrl) return null;
      const page = await arr(cfg,'queue?page=1&pageSize=1000&includeMovie=true&includeSeries=true&includeEpisode=true',{signal:AbortSignal.timeout(2100)});
      return {records:page.records,label:cfg.label};
    });
    const map = await live();
    let progress = byHash(map,row.attemptedDownloadId);
    if (!progress) {
      const queue=await queues;
      const rows = (queue?.records || []).filter(q => {
        if (row.attemptedDownloadId && String(q.id)===String(row.attemptedDownloadId) && /^\d+$/.test(row.attemptedDownloadId)) return true;
        if (q.downloadId && row.attemptedDownloadId) return String(q.downloadId).toLowerCase() === String(row.attemptedDownloadId).toLowerCase();
        const id = row.library === 'tv' ? q.series?.tmdbId : q.movie?.tmdbId;
        return id && String(id) === String(row.tmdbId);
      });
      const q = rows[0];
      if (q && rows.every(r => r.downloadId === q.downloadId) && !/failed|warning/i.test(q.status)) {
        progress = byHash(map,q.downloadId);
        const left = q.sizeleft ?? q.sizeLeft;
        if (!progress && q.size > 0 && Number.isFinite(left) && left >= 0 && left <= q.size)
          progress = {percent:100*(1-left/q.size),eta:q.timeleft || '',progressSource:queue.label};
      }
    }
    if (!progress || (row.status==='importing' && progress.progressSource!=='Deluge')) return row;
    const done = progress.percent >= 100;
    return {...row,...progress,status:done?'importing':'downloading',label:done?'Importing':'Downloading',
      message:done?'Download complete. Waiting for import.':'Downloading · '+progress.progressSource};
  }
  return { update, live, byHash };
}
module.exports = { createLiveDownloads };
