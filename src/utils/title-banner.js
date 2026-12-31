export function bannerKey(user, kind, item) {
  const id = item.id || item.localId;
  return user != null && id ? JSON.stringify(['banner-v1', user, kind, id]) : null;
}

export function bannerSource(item, mode) {
  const music = mode === 'theme';
  const pattern = music ? /(?:^|[ /_.-])theme(?:[ _-]music)?\.(mp3|m4a|aac|wav|flac|ogg)$/i
    : /(?:^|[ /_.-])trailer(?:[ _.-]\d+)?\.(mp4|m4v|mov|webm)$/i;
  const explicit = music ? item.theme || item.themeMusic : item.trailer;
  const paths = Object.values(item.files || {}).map(file => file?.sourcePath || file?.path);
  for (const path of [explicit, ...paths]) {
    if (typeof path !== 'string' || !/^\/(?!\/)/.test(path) || path.includes('\\')) continue;
    const raw = path.startsWith('/api/file?') ? new URLSearchParams(path.split('?')[1]).get('path') : path;
    if (!raw || (path !== explicit && !pattern.test(raw))) continue;
    if (!(music ? /\.(mp3|m4a|aac|wav|flac|ogg)$/i : /\.(mp4|mov|m4v|webm|mkv)$/i).test(raw)) continue;
    return /^\/(media\/|api\/file\?)/.test(path) ? path : '/api/file?path=' + encodeURIComponent(path);
  }
  return '';
}
