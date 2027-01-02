// Home needs artwork for a handful of progress cards, not fully enriched objects
// for every song. Index paths cheaply; resolve companion files only on a match.
export function createHomeMusicLookup(artists, normalize) {
  const paths = new Map();
  const records = [];
  const resolved = new Map();
  for (const artist of artists) {
    const files = Object.values(artist.files || {});
    for (const file of files) {
      if (!['audio', 'audiobook'].includes(file.type)) continue;
      const record = { file, artist, files };
      records.push(record);
      for (const path of [file.path, file.sourcePath]) {
        if (path && !paths.has(String(path).trim())) paths.set(String(path).trim(), record);
      }
    }
  }
  return (progress = {}) => {
    const path = String(progress.path || progress.sourcePath || progress.id || '').trim();
    const title = String(progress.title || progress.name || '').trim().toLowerCase();
    const artist = String(progress.artist || '').trim().toLowerCase();
    let record = paths.get(path);
    if (!record && title) {
      record = records.find((candidate) => {
        candidate.summary ||= normalize(candidate.file, candidate.artist, []);
        return String(candidate.summary.title || '').trim().toLowerCase() === title &&
          (!artist || String(candidate.summary.artist || '').trim().toLowerCase() === artist);
      });
    }
    if (!record) return null;
    if (!resolved.has(record)) resolved.set(record, {
      ...normalize(record.file, record.artist, record.files), artistFolder: record.artist,
    });
    return resolved.get(record);
  };
}

export function recentYouTubeEntries(creators, limit = 6) {
  // Preserve the existing display order without enriching every archived video.
  const entries = [];
  for (let i = creators.length - 1; i >= 0 && entries.length < limit; i--) {
    const creator = creators[i];
    const videos = Object.values(creator.videos || {});
    for (let j = videos.length - 1; j >= 0 && entries.length < limit; j--) {
      entries.push({ ...videos[j], creatorId: creator.id, creatorName: creator.name });
    }
  }
  return entries;
}

export async function mapWithConcurrency(items, mapper, concurrency = 4) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, Math.max(1, concurrency)) }, worker));
  return results;
}

export function createSharedIndexLoader(load) {
  let current = null;
  return (refresh = false) => {
    if (refresh || !current) {
      const pending = Promise.resolve().then(load);
      current = pending;
      const clear = () => { if (current === pending) current = null; };
      pending.then((value) => { if (!value) clear(); }, clear);
    }
    return current;
  };
}

// One closure per signed-in app. Always revalidate forced refreshes on the server.
export function createIndexReader(fetcher = fetch) {
  let prior = null;
  let sequence = 0;
  return async () => {
    const id = ++sequence;
    const snapshot = prior;
    const headers = { 'X-Homestead-Index': '1', 'X-Homestead-Page': 'manifest' };
    if (snapshot) headers['If-None-Match'] = snapshot.tag;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetcher('/data/media-index.json', { headers, cache: 'no-store' });
        const tag = response.headers.get('etag');
        if (response.status === 304 && snapshot && tag === snapshot.tag) return snapshot.data;
        if (!response.ok) throw new Error('Index unavailable');
        let data = await response.json();
        const descriptors = data.indexPages === 1 ? data.descriptors : null;
        if (descriptors) {
          const libraries = Object.create(null);
          let expired = false;
          for (const [name, spec] of Object.entries(descriptors)) {
            if (spec.version && snapshot?.descriptors?.[name]?.version === spec.version) {
              libraries[name] = snapshot.data.libraries[name];
              continue;
            }
            const rows = spec.array ? [] : Object.create(null);
            for (const page of spec.ids) {
              if (id !== sequence) return null;
              const result = await fetcher('/data/media-index.json', {cache:'no-store',
                headers:{'X-Homestead-Index':'1','X-Homestead-Page':page}});
              if (result.status === 409) { expired = true; break; }
              if (!result.ok) throw new Error('Index page unavailable');
              const records = await result.json();
              for (const [key, row] of Object.entries(records)) {
                if (Object.hasOwn(rows,key) || (spec.array && String(rows.length) !== key)) throw new Error('Invalid index page');
                rows[key] = row;
              }
            }
            if (expired) break;
            libraries[name] = rows;
          }
          if (expired) continue;
          const root = {...data.root, libraries};
          for (const name of data.aliases) root[name] = libraries[name];
          data = root;
        }
        if (id === sequence) prior = tag?.startsWith('W/"hs1-') ? { tag, data, descriptors } : null;
        return data;
      }
      throw new Error('Library changed during refresh');
    } catch {
      if (id === sequence) prior = null;
      return null;
    }
  };
}
