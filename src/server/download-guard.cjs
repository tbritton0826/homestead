const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const dangerous = /\.(?:exe|com|scr|pif|ms[ipt]|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|scf|cpl|dll|reg|jar|sh|appimage|quarantined)(?:[ .]*$|\.(?:mkv|mp4|avi|mov|m4v|webm)$)/i;
const archive = /\.(?:zip|rar|7z|iso)[ .]*$/i;
function blockedName(name) {
  return dangerous.test(String(name).replace(/[\u202a-\u202e\u2066-\u2069]/g, ''));
}
function blockedFile(file) {
  return [file.name, file.path, file.sourcePath].some(value => value && (blockedName(value) || archive.test(value)));
}

// Read the ZIP directory only. Never inflate, extract or run a member.
// Unknown formats and oversized tables stay blocked and require review.
async function inspectZip(file, size) {
  const unknown = "Unverified ZIP archive";
  if (size < 22) return unknown;
  const handle = await fs.promises.open(file, 'r');
  try {
    const length = Math.min(size, 65557);
    const tail = Buffer.alloc(length);
    if ((await handle.read(tail, 0, length, size - length)).bytesRead !== length) return unknown;
    const end = tail.lastIndexOf(Buffer.from([80,75,5,6]));
    if (end < 0 || end + 22 > length) return unknown;
    const entries = tail.readUInt16LE(end + 10);
    const bytes = tail.readUInt32LE(end + 12);
    const offset = tail.readUInt32LE(end + 16);
    if (!entries || entries > 4096 || bytes > 2 * 1024 * 1024 || offset + bytes > size - length + end) return unknown;
    const table = Buffer.alloc(bytes);
    if ((await handle.read(table, 0, bytes, offset)).bytesRead !== bytes) return unknown;
    let pos = 0;
    for (let i = 0; i < entries; i++) {
      if (pos + 46 > bytes || table.readUInt32LE(pos) !== 0x02014b50) return unknown;
      const start = pos + 46, stop = start + table.readUInt16LE(pos + 28);
      const name = table.toString('utf8', start, stop);
      pos = stop + table.readUInt16LE(pos + 30) + table.readUInt16LE(pos + 32);
      if (pos > bytes) return unknown;
      if (blockedName(name)) return "Executable or script inside ZIP";
      if (archive.test(name)) return "Nested archive";
    }
    return "Archive in video library";
  } finally { await handle.close(); }
}

// A video should never start with a Windows executable signature.
// Only read two bytes, even for multi-gigabyte files.
async function executableHeader(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const header = Buffer.alloc(2);
    const { bytesRead } = await handle.read(header, 0, 2, 0);
    return bytesRead === 2 && header[0] === 0x4d && header[1] === 0x5a;
  } finally { await handle.close(); }
}

async function inspect(file, size) {
  if (blockedName(file)) return "Executable, script or shortcut";
  if (/\.zip$/i.test(file)) return inspectZip(file, size);
  if (archive.test(file)) return "Unverified archive or disk image";
  return "";
}

function clean(value) {
  return String(value).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '').slice(-300);
}
function alertFor(library, relative, signature, reason) {
  const key = createHash('sha256').update(JSON.stringify([library, relative, signature])).digest('hex');
  return {
    id: 'activity-job-download-' + key,
    activityType: 'suspicious-download', libraryId: library, source: 'Download protection',
    title: 'Suspicious download · ' + clean(path.basename(relative)),
    notes: reason + ' · ' + clean(relative) + '. Not a playable video. Do not open it. Review the download source and quarantine the file. Homestead has not moved or deleted it.',
    status: 'needs-attention', retryable: false, cancellable: false,
  };
}

function recordAlerts(store, alerts) {
  const items = store.read();
  const known = new Set(items.map(item => item.id));
  const stamp = new Date().toISOString();
  let added = 0;
  for (const alert of alerts) {
    if (known.has(alert.id)) continue;
    known.add(alert.id);
    items.push({ ...alert, createdAt: stamp, updatedAt: stamp });
    added++;
  }
  if (added) store.write(items);
  return added;
}

module.exports = { archive, blockedName, blockedFile, executableHeader, inspect, alertFor, recordAlerts };
