export function movieCaption({ title, year, releaseDate, posterYear }) {
  const suffix = title.match(/^(.+?)\s+\((\d{4})\)\s*$/);
  if (suffix && (!year || String(year) === suffix[2])) {
    return { title: suffix[1], year: suffix[2] };
  }
  return { title, year: year || String(releaseDate || '').match(/^\d{4}\b/)?.[0] || posterYear || '' };
}
