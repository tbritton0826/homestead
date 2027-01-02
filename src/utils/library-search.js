// Search returns navigation identities. Resolve files again in the destination library.
export function musicSearchRows(artists, match, cleanTitle, artwork) {
  const hits = new Map();
  for (const artist of Object.values(artists || {})) {
    const name = artist.name || artist.title || artist.artist;
    const base = {type:'music', library:'music', status:'owned', icon:'🎵', ...artwork(artist)};
    if (name) hits.set('artist:'+name, {...base, id:artist.id || name, artist:name, title:name, subtitle:'Music Artist'});
    for (const file of artist.files || []) {
      const path = file.path || file.sourcePath;
      if (!path || !['audio','audiobook'].includes(file.type)) continue;
      const tags = {...file.tags, ...file.metadata};
      const performer = tags.artist || tags.albumArtist || name || 'Unknown Artist';
      const parts = path.split('/');
      const folder = /^(cd|disc|disk)\s*\d+$/i.test(parts.at(-2)) ? parts.at(-3) : parts.at(-2);
      const album = tags.album || (folder !== name ? folder : '');
      const albumTitle = album && (match('album:'+artist.id+':'+album)?.title || album);
      const track = match('track:'+path);
      const title = track?.title || tags.title || file.title || cleanTitle((file.name || parts.at(-1)).replace(/\.[^.]+$/, ''), performer);
      const id = 'song:'+path;
      const subtitle = ['Song',performer,albumTitle].filter(Boolean).join(' · ');
      hits.set(id,{...base,id,title,subtitle,artist:performer,trackPath:path,searchText:[title,subtitle,name].join(' ')});
    }
  }
  return [...hits.values()];
}

export function youtubeSearchRows(creators, series, artwork) {
  const hits = new Map();
  for (const creator of creators) {
    const title = creator.displayName || creator.name || creator.title;
    const creatorId = creator.id || title;
    const base = {type:'youtube',library:'youtube',status:'owned',icon:'▶️',creatorId,...artwork(creator)};
    if (title) hits.set('creator:'+creatorId,{...base,id:creatorId,title,subtitle:'YouTube Creator'});
    for (const video of Object.values(creator.videos || {})) {
      const videoPath = video.path || video.sourcePath || video.publicPath || video.file || video.filename || video.url;
      if (!videoPath) continue;
      const name = video.metadata?.title || video.title || video.name || videoPath.split('/').pop();
      const group = video.series || video.seriesName || video.playlistTitle || video.metadata?.series || video.metadata?.playlistTitle;
      const id = 'video:'+videoPath;
      hits.set(id,{...base,id,title:name,videoPath,poster:video.thumbnail || video.thumb || base.poster,
        subtitle:['Video',title,group].filter(Boolean).join(' · ')});
    }
  }
  for (const item of series) {
    if (!item.videoCount) continue;
    const id = 'series:'+item.id;
    hits.set(id,{id,seriesId:item.id,title:item.title,subtitle:'YouTube Series · '+item.videoCount+' videos',
      type:'youtube',library:'youtube',status:'owned',icon:'▶️',poster:item.poster || item.videos?.[0]?.thumbnail});
  }
  return [...hits.values()];
}
