export function movieCaption({ title, year, releaseDate, posterYear }) {
  const suffix = String(title || '').match(/^(.+?)\s+(?:\((\d{4})\)|\[(\d{4})\])\s*$/);
  const release = suffix?.[2] || suffix?.[3];
  if (suffix && (!year || String(year) === release)) {
    return { title: suffix[1], year: release };
  }
  return { title, year: year || String(releaseDate || '').match(/^\d{4}\b/)?.[0] || posterYear || '' };
}
