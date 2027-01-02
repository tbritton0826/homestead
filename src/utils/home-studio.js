export const homePresets = {
  Default: ['#101521','#1c2230','#f4f6ff','#9476ff',90],
  Light: ['#edf2f9','#ffffff','#172338','#3156c9',94],
  Dark: ['#08090d','#181b23','#f2f4fb','#b6a1ff',96],
  Aurora: ['#061227','#101c34','#efffff','#68efd3',72],
};
export const homeScope = {bucket:'pages',scopeId:'home:studio'};
export const homeSwitches = ['libraryStats','recentActivity','continueWatching','recentlyAdded','relatedItems','grid','recentFirst','showTitle','showYear','showOverview'];
export function homeLook(name) {
  const [base,panel,ink,accent,opacity] = homePresets[name] || homePresets.Default;
  return {theme:name,base,panel,ink,accent,opacity};
}
export function cleanHome(value) {
  const result = {};
  if (!value || typeof value !== 'object') return result;
  for (const key of homeSwitches) if (typeof value[key] === 'boolean') result[key] = value[key];
  if (['standard','compact'].includes(value.pinLayout)) result.pinLayout=value.pinLayout;
  if (Array.isArray(value.homePins)) result.homePins=[...new Set(value.homePins.filter(id=>['movies','tv','books','music','youtube','photos'].includes(id)))];
  if (['grid','list','carousel'].includes(value.layout)) result.layout=value.layout;
  for (const [key,min,max] of [['titleSize',12,24],['tileSize',96,220],['spacing',6,32]]) {
    if (Number.isFinite(value[key])) result[key] = Math.min(max,Math.max(min,Math.round(value[key])));
  }
  for (const key of ['backdrop','music']) {
    if (typeof value[key] === 'string' && value[key].length <= 1024) result[key] = value[key];
  }
  const look = value.look;
  if (look && Object.hasOwn(homePresets,look.theme)) result.look = homeLook(look.theme);
  if (look?.theme === 'Custom') {
    result.look = homeLook('Custom');
    for (const key of ['base','panel','ink','accent']) {
      if (/^#[0-9a-f]{6}$/i.test(look[key])) result.look[key] = look[key];
    }
    if (Number.isFinite(look.opacity)) result.look.opacity = Math.max(0,Math.min(100,Math.round(look.opacity)));
  }
  return result;
}
export function homeStyle({look,tileSize,spacing}) {
  const css = {};
  if (look && look.theme !== 'Default') {
    for (const key of ['base','panel','ink','accent']) css['--hs-'+key] = look[key];
    css['--hs-alpha'] = look.opacity + '%';
  }
  if (tileSize) css['--hs-width'] = tileSize + 'px';
  if (spacing) css['--hs-gap'] = spacing + 'px';
  return css;
}

// Resolve saved selections against the current, permission-filtered index.
// Never use a saved value directly as a URL.
export function homeMedia(libraries = {}) {
  const options = new Map();
  for (const library of ['photos','movies','music']) {
    for (const [id,item] of Object.entries(libraries[library] || {})) {
      for (const file of Object.values(item?.files || {})) {
        const path = file?.sourcePath || file?.filePath || file?.path;
        if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) continue;
        const source = path.startsWith('/api/file?') ? new URLSearchParams(path.split('?')[1]).get('path') : path;
        if (!source || !source.startsWith('/') || source.includes('..')) continue;
        const name = source.split('/').pop();
        const kind = /\.(mp3|m4a|aac|wav)$/i.test(name) ? 'music'
          : /\.(mov|mp4|m4v)$/i.test(name) ? 'video'
          : /\.(jpg|jpeg|png|webp|gif)$/i.test(name) ? 'image' : '';
        if (!kind || (library==='music' && kind!=='music') || (library==='movies' && kind!=='video')) continue;
        const key = library+':'+(item.id ?? id)+'/'+name;
        // Ambiguous filenames must be left unselected.
        if (options.has(key)) { options.set(key,null); continue; }
        options.set(key,{key,kind,label:[item.title || item.name || item.artist,name].filter(Boolean).join(' · '),
          url:'/api/file?path='+encodeURIComponent(source)});
      }
    }
  }
  return [...options.values()].filter(Boolean);
}
