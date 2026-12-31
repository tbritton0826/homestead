const { createHash, randomUUID } = require('node:crypto');

const positive = value => Number.isSafeInteger(value) && value > 0;
const text = value => String(value || '').replace(/https?:\/\/\S+|magnet:\S+/gi, '[link]').slice(0, 250);
const unique = list => [...new Set(list)].sort((a,b) => a-b);
const fail = (message, status=409) => { throw Object.assign(new Error(message), { publicStatus: status }); };

async function queue(integration, call) {
  const tv = integration.id === 'sonarr';
  const groups = new Map();
  const params = tv ? 'includeSeries=true&includeEpisode=true' : 'includeMovie=true';
  const page = await call(integration, 'queue?page=1&pageSize=1000&'+params);
  if (!Array.isArray(page?.records) || page.totalRecords > page.records.length)
    fail('The queue is incomplete. Manage downloads directly in '+integration.label+'.');
  for (const row of page.records) {
    if (!row.downloadId) continue;
    const hash = String(row.downloadId).toLowerCase();
    if (!groups.has(hash)) groups.set(hash, []);
    groups.get(hash).push(row);
  }
  const result = [];
  for (const [hash, rows] of groups) {
    const row = rows[0];
    const media = tv ? row.series : row.movie;
    const owners = unique(rows.map(r => tv ? r.seriesId : r.movieId));
    const episodeIds = tv ? unique(rows.map(r => r.episodeId)) : [];
    if (!positive(owners[0]) || owners.length !== 1 || episodeIds.some(id => !positive(id)) ||
        rows.some(r => !positive(r.id) || r.protocol !== 'torrent' || r.downloadClient !== row.downloadClient ||
          !['queued','paused','downloading','warning','failed'].includes(String(r.status).toLowerCase()) ||
          /import|completed/i.test(r.trackedDownloadState || '') || r.sizeleft === 0)) continue;
    const seasons = unique(rows.map(r=>r.episode?.seasonNumber ?? r.seasonNumber));
    const season = tv && seasons.length === 1 ? seasons[0] : null;
    const numbers = tv ? unique(rows.map(r=>r.episode?.episodeNumber)) : [];
    const scope = tv ? episodeIds.length===1 ? 'episodeId='+episodeIds[0] :
      Number.isInteger(season) ? 'seriesId='+owners[0]+'&seasonNumber='+season : '' : 'movieId='+owners[0];
    const id = createHash('sha256').update(JSON.stringify([integration.baseUrl,integration.id,hash,
      row.downloadClient,owners,episodeIds,unique(rows.map(r=>r.id)),row.title])).digest('hex');
    const progress = row.size > 0 && Number.isFinite(row.sizeleft) ?
      Math.max(0,Math.min(100,Math.round(100*(1-row.sizeleft/row.size)))) : null;
    result.push({hash, queueId:row.id, owner:owners[0], episodeIds, season, numbers, scope,
      public: {id, title:text(media?.title || row.title), release:text(row.title), progress,
        count:tv ? episodeIds.length : 1, searchable:Boolean(scope), status:text(row.status)}});
  }
  return {jobs:result, hashes:new Set(groups.keys())};
}

function eligible(release, job) {
  if (release.protocol !== 'torrent' || !positive(release.indexerId) || !release.guid || !release.title ||
      release.rejected || release.rejections?.length || release.downloadAllowed === false ||
      release.approved === false || release.seeders === 0 || text(release.title) === job.public.release ||
      String(release.infoHash || '').toLowerCase() === job.hash || String(release.guid).toLowerCase().includes(job.hash) ||
      /\.(exe|scr|bat|cmd|lnk|ps1|msi|com|vbs|js)(?:$|[\s.])/i.test(release.title)) return false;
  if (!job.episodeIds.length) return !release.movieId || release.movieId === job.owner;
  if (release.seriesId && release.seriesId !== job.owner) return false;
  if (release.episodeIds?.length) return JSON.stringify(unique(release.episodeIds)) === JSON.stringify(job.episodeIds);
  if (release.fullSeason || release.seasonNumber !== job.season || !release.episodeNumbers?.length ||
      !job.numbers.every(Number.isInteger)) return false;
  return JSON.stringify(unique(release.episodeNumbers)) === JSON.stringify(job.numbers);
}

function install(app, access, integrationFor, call, liveDownloads) {
  const choices = new Map(), locks = new Set();
  app.post('/api/requests/torrents', access.requireSession, async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    const {library,action,id,choice,confirmed} = req.body || {};
    const user = access.accessContext(req).user;
    if (!['movies','tv'].includes(library) || !access.canAccessLibrary(req,library) ||
        user?.role !== 'owner' || user.readOnly) return res.status(403).json({ok:false,message:'Owner access required.'});
    const integration = integrationFor(library);
    if (!integration?.baseUrl || !integration.apiKey)
      return res.status(400).json({ok:false,message:'Configure the direct '+(library==='tv'?'Sonarr':'Radarr')+' connection first.'});
    let held=false;
    try {
      if (!['queue','search','switch','cancel'].includes(action)) fail('Invalid action.',400);
      const changing = action==='switch' || action==='cancel';
      if (changing) {
        if (confirmed !== true || !id) fail('Confirmation required.',400);
        if (locks.has(id)) fail('This download is already being changed.');
        locks.add(id); held=true;
      }
      const {jobs} = await queue(integration,call);
      if (action==='queue') {
        const client = jobs.length && liveDownloads ? await liveDownloads.live() : null;
        return res.json({ok:true,jobs:jobs.map(j=>{
          const now = liveDownloads?.byHash(client,j.hash);
          return now ? {...j.public,progress:Math.round(now.percent), ...now} : j.public;
        })});
      }
      const job=jobs.find(j=>j.public.id===id);
      if (!job) fail('This transfer has changed or finished. Refresh the queue.');
      const now=Date.now();
      for (const [token,c] of choices) if(c.until<=now) choices.delete(token);
      if (action==='search') {
        if (!job.scope) fail('Use Sonarr to review this multi-season transfer.');
        const candidates=await call(integration,'release?'+job.scope);
        if (!Array.isArray(candidates)) fail('The release search returned no results.');
        const releases=candidates.filter(r=>eligible(r,job)).sort((a,b)=>(b.seeders??-1)-(a.seeders??-1))
          .slice(0,80).map(r=>{
            const token=randomUUID();
            choices.set(token,{id,user:user.id,until:Date.now()+300000,body:{guid:r.guid,indexerId:r.indexerId}});
            if (choices.size>800) choices.delete(choices.keys().next().value);
            return {id:token,title:text(r.title),indexer:text(r.indexer),size:r.size,seeders:r.seeders??null};
          });
        return res.json({ok:true,releases});
      }
      let partial;
      if (action==='switch') {
        const selected=choices.get(choice);
        if (!selected || selected.id!==id || selected.user!==user.id) fail('Selection expired. Search again.');
        choices.delete(choice);
        // The previous transfer stays in place until the provider accepts the replacement.
        await call(integration,'release',{method:'POST',body:JSON.stringify(selected.body)});
        partial='Replacement accepted. Check the queue before retrying. The original may still be active.';
      } else {
        const tv=library==='tv';
        const body=tv ? {episodeIds:job.episodeIds,monitored:false} : {movieIds:[job.owner],monitored:false};
        await call(integration,tv?'episode/monitor':'movie/editor',{method:'PUT',body:JSON.stringify(body)});
        partial='Monitoring disabled. Check the queue. The original transfer may still be active.';
      }
      try {
        const current=await queue(integration,call);
        if (current.jobs.some(j=>j.public.id===id)) {
          await call(integration,'queue/'+job.queueId+'?removeFromClient=true&blocklist=false&skipRedownload=true&changeCategory=false',{method:'DELETE'});
        } else if (current.hashes.has(job.hash)) fail(partial);
        if ((await queue(integration,call)).hashes.has(job.hash)) fail(partial);
      } catch { fail(partial); }
      return res.json({ok:true,message:action==='cancel'?'Monitoring disabled. Transfer left the active queue.':'Replacement accepted. Previous transfer left the active queue.'});
    } catch(error) {
      return res.status(error.publicStatus || 502).json({ok:false,message:error.publicStatus ? error.message :
        integration.label+' could not confirm the action. Refresh the queue before retrying.'});
    } finally { if (held) locks.delete(id); }
  });
}
module.exports={install};
