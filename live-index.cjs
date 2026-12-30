const downloadGuard = require("./src/server/download-guard.cjs");
const path = require("node:path");

// Shared by server-side consumers and the isolated index response worker.
function createLiveIndex({dataDir, readJsonFile, readSetupConfig, readMetadataMatches, fs = require("node:fs")}) {
const readJsonIfExists = readJsonFile;
function resolveCaseInsensitivePath(candidate = "") {
  const normalized = path.normalize(String(candidate || ""));
  if (!normalized) return "";
  if (fs.existsSync(normalized)) return normalized;

  const parsed = path.parse(normalized);
  const parts = normalized
    .slice(parsed.root.length)
    .split(path.sep)
    .filter(Boolean);

  let current = parsed.root || path.sep;

  for (const part of parts) {
    if (!fs.existsSync(current)) return "";
    let entries = [];
    try {
      entries = fs.readdirSync(current);
    } catch {
      return "";
    }

    const exact = entries.find((entry) => entry === part);
    const insensitive =
      exact ||
      entries.find(
        (entry) =>
          String(entry).toLowerCase() === String(part).toLowerCase()
      );

    if (!insensitive) return "";
    current = path.join(current, insensitive);
  }

  return fs.existsSync(current) ? current : "";
}

function resolveHomesteadFilePath(requestedPath = "") {
  const raw = String(requestedPath || "").trim();
  if (!raw) return "";

  const decoded = (() => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();

  const normalizedWebPath = decoded.replace(/\\/g, "/");
  const setupConfig = readSetupConfig();
  const mappings = setupConfig?.folderMappings || {};
  const mediaRoot = process.env.MEDIA_ROOT || "/media";
  const candidates = new Set([
    decoded,
    path.resolve(decoded),
  ]);

  const mediaMatch = normalizedWebPath.match(
    /^\/?media\/([^/]+)\/(.+)$/i
  );

  if (mediaMatch) {
    const librarySegment = String(mediaMatch[1] || "").trim();
    const relativePath = String(mediaMatch[2] || "").trim();
    const aliases = {
      performer: "performers",
      performers: "performers",
      personal: "personal",
      girls: "girls",
      celebrity: "celebrities",
      celebrities: "celebrities",
      movie: "movies",
      movies: "movies",
      tv: "tv",
      photo: "photos",
      photos: "photos",
    };
    const libraryKey =
      aliases[librarySegment.toLowerCase()] ||
      librarySegment;

    candidates.add(path.join(mediaRoot, librarySegment, relativePath));
    candidates.add(path.join(mediaRoot, libraryKey, relativePath));
    candidates.add(path.join(__dirname, "media", librarySegment, relativePath));
    candidates.add(path.join(__dirname, "media", libraryKey, relativePath));

    for (const mappedRoot of normalizeFolderList(mappings[libraryKey])) {
      candidates.add(path.join(mappedRoot, relativePath));
    }

    for (const adultRoot of normalizeFolderList(mappings.adult)) {
      candidates.add(
        path.join(adultRoot, librarySegment, relativePath)
      );
      candidates.add(path.join(adultRoot, libraryKey, relativePath));
    }
  } else if (/^\/?media\//i.test(normalizedWebPath)) {
    const relativePath = normalizedWebPath.replace(/^\/?media\//i, "");
    candidates.add(path.join(mediaRoot, relativePath));
    candidates.add(path.join(__dirname, "media", relativePath));
  }

  for (const candidate of candidates) {
    const resolved = resolveCaseInsensitivePath(candidate);
    if (resolved && fs.statSync(resolved).isFile()) return resolved;
  }

  return "";
}


function normalizeProfileIdentity(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
}

function profileIdentityKeys(profile = {}) {
  const keys = new Set();

  const pathCandidates = [
    profile.profileDir,
    profile.folderPath,
    profile.sourcePath,
    profile.path,
    profile.metadataPath
      ? path.dirname(profile.metadataPath)
      : "",
  ];

  pathCandidates
    .filter(Boolean)
    .forEach((candidate) =>
      keys.add(`path:${normalizeProfileIdentity(candidate)}`)
    );

  const idCandidates = [
    profile.id,
    profile.folderName,
    profile.slug,
  ];

  idCandidates
    .filter(Boolean)
    .forEach((candidate) =>
      keys.add(`id:${slugifyAdultProfileName(candidate)}`)
    );

  const nameCandidates = [
    profile.name,
    profile.title,
    profile.displayName,
  ];

  nameCandidates
    .filter(Boolean)
    .forEach((candidate) =>
      keys.add(`name:${slugifyAdultProfileName(candidate)}`)
    );

  return [...keys].filter(
    (key) => !key.endsWith(":")
  );
}


function resolveProfilePosterCandidate(profileDir = "", value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";

  if (/^https?:\/\//i.test(raw) || /^data:/i.test(raw)) {
    return raw;
  }

  if (/^\/media\//i.test(raw)) {
    const resolved = resolveHomesteadFilePath(raw);
    // Do not let a stale metadata path hide a real image that can be
    // discovered in the profile folder.
    return resolved || "";
  }

  const candidates = [
    raw,
    path.isAbsolute(raw) ? raw : "",
    profileDir ? path.join(profileDir, raw) : "",
    profileDir ? path.join(profileDir, path.basename(raw)) : "",
  ].filter(Boolean);

  for (const candidate of candidates) {
    const resolved = resolveCaseInsensitivePath(candidate);
    if (resolved && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return resolved;
    }
  }

  return "";
}

function discoverProfilePoster(profileDir = "") {
  if (!profileDir || !fs.existsSync(profileDir)) return "";

  const preferredNames = [
    "poster.jpg",
    "poster.jpeg",
    "poster.png",
    "poster.webp",
    "poster.heic",
    "poster.heif",
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "cover.webp",
    "cover.heic",
    "cover.heif",
    "profile.jpg",
    "profile.jpeg",
    "profile.png",
    "profile.webp",
    "profile.heic",
    "profile.heif",
    "headshot.jpg",
    "headshot.jpeg",
    "headshot.png",
    "headshot.webp",
    "headshot.heic",
    "headshot.heif",
  ];

  // All preferred names share the same directory. Avoid walking every
  // ancestor for each missing candidate, particularly on network storage.
  let names = [];
  try { names = fs.readdirSync(profileDir); } catch { /* try subfolders */ }
  for (const name of preferredNames) {
    const entry = names.includes(name) ? name : names.find(value => value.toLowerCase() === name);
    if (!entry) continue;
    const resolved = path.join(profileDir, entry);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
  }

  const candidateFolders = [
    profileDir,
    path.join(profileDir, "photos"),
    path.join(profileDir, "images"),
    path.join(profileDir, "nudes"),
  ];

  for (const folder of candidateFolders) {
    if (!fs.existsSync(folder)) continue;

    let entries = [];
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }

    const firstImage = entries.find(
      (entry) =>
        entry.isFile() &&
        /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(entry.name)
    );

    if (firstImage) return path.join(folder, firstImage.name);
  }

  return "";
}

function chooseProfilePoster(profileDir = "", ...values) {
  const selected = require("./src/server/profile-import-artwork.cjs").selectedProfileArtwork(profileDir,
    readJsonIfExists(path.join(profileDir, "metadata.json"), {}), "poster", fs);
  if (selected) return "/api/file?path=" + encodeURIComponent(selected.file) + "&v=" + encodeURIComponent(selected.revision);
  for (const value of values) {
    const resolved = resolveProfilePosterCandidate(profileDir, value);
    if (resolved) return resolved;
  }

  return discoverProfilePoster(profileDir);
}

function mergeProfileRecords(primary = {}, incoming = {}) {
  return {
    ...incoming,
    ...primary,
    id:
      primary.id ||
      incoming.id ||
      primary.folderName ||
      incoming.folderName ||
      slugifyAdultProfileName(
        primary.name ||
          incoming.name ||
          primary.title ||
          incoming.title ||
          ""
      ),
    name:
      primary.name ||
      incoming.name ||
      primary.title ||
      incoming.title ||
      "",
    title:
      primary.title ||
      incoming.title ||
      primary.name ||
      incoming.name ||
      "",
    profileDir:
      primary.profileDir ||
      primary.folderPath ||
      primary.sourcePath ||
      primary.path ||
      incoming.profileDir ||
      incoming.folderPath ||
      incoming.sourcePath ||
      incoming.path ||
      "",
    folderPath:
      primary.folderPath ||
      primary.profileDir ||
      incoming.folderPath ||
      incoming.profileDir ||
      "",
    sourcePath:
      primary.sourcePath ||
      primary.profileDir ||
      incoming.sourcePath ||
      incoming.profileDir ||
      "",
    path:
      primary.path ||
      primary.profileDir ||
      incoming.path ||
      incoming.profileDir ||
      "",
    metadataPath:
      primary.metadataPath ||
      primary.metadataFile ||
      incoming.metadataPath ||
      incoming.metadataFile ||
      "",
    poster: chooseProfilePoster(
      primary.profileDir ||
        primary.folderPath ||
        primary.sourcePath ||
        primary.path ||
        incoming.profileDir ||
        incoming.folderPath ||
        incoming.sourcePath ||
        incoming.path ||
        "",
      primary.poster,
      primary.posterPath,
      primary.image,
      primary.thumbnail,
      incoming.poster,
      incoming.posterPath,
      incoming.image,
      incoming.thumbnail
    ),
    updatedAt:
      primary.updatedAt ||
      incoming.updatedAt ||
      "",
  };
}

function dedupeProfileLibrary(records = {}) {
  const output = {};
  const identityToKey = new Map();

  Object.entries(
    records && typeof records === "object" ? records : {}
  ).forEach(([recordKey, rawRecord]) => {
    const record =
      rawRecord && typeof rawRecord === "object"
        ? { ...rawRecord }
        : {};
    const candidate = {
      ...record,
      id: record.id || recordKey,
    };
    const identities = profileIdentityKeys(candidate);

    let existingKey = "";
    for (const identity of identities) {
      if (identityToKey.has(identity)) {
        existingKey = identityToKey.get(identity);
        break;
      }
    }

    if (!existingKey) {
      const canonicalKey =
        candidate.id ||
        candidate.folderName ||
        slugifyAdultProfileName(
          candidate.name || candidate.title || recordKey
        ) ||
        recordKey;

      output[canonicalKey] = candidate;
      identities.forEach((identity) =>
        identityToKey.set(identity, canonicalKey)
      );
      return;
    }

    output[existingKey] = mergeProfileRecords(
      output[existingKey],
      candidate
    );

    profileIdentityKeys(output[existingKey]).forEach(
      (identity) => identityToKey.set(identity, existingKey)
    );
  });

  return output;
}

const BOOK_EBOOK_EXTENSIONS = new Set([".epub", ".pdf", ".mobi", ".azw", ".azw3", ".cbz", ".cbr"]);
const BOOK_AUDIO_EXTENSIONS = new Set([".m4b", ".mp3", ".m4a", ".flac", ".aac", ".ogg", ".wav"]);
let nestedBooksLibraryCache = { expiresAt: 0, library: null };

function configuredBookRoots() {
  const mappings = readSetupConfig()?.folderMappings || {};
  return [...new Set([
    ...normalizeFolderList(mappings.books),
    ...normalizeFolderList(mappings.ebooks),
    ...normalizeFolderList(mappings.audiobooks),
    "/media/books",
  ].map((value) => path.resolve(String(value || ""))).filter((value) => {
    try { return fs.statSync(value).isDirectory(); } catch { return false; }
  }))];
}

function scanNestedBooksLibrary(existingLibrary = {}, { force = false } = {}) {
  if (!force && nestedBooksLibraryCache.library && nestedBooksLibraryCache.expiresAt > Date.now()) return nestedBooksLibraryCache.library;
  const roots = configuredBookRoots();
  if (!roots.length) return existingLibrary || {};
  const discoveredFiles = [];
  for (const root of roots) {
    const pending = [{ folder: root, depth: 0 }];
    while (pending.length && discoveredFiles.length < 25000) {
      const current = pending.pop();
      let entries = [];
      try { entries = fs.readdirSync(current.folder, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const absolutePath = path.join(current.folder, entry.name);
        if (entry.isDirectory() && current.depth < 7) {
          pending.push({ folder: absolutePath, depth: current.depth + 1 });
          continue;
        }
        if (!entry.isFile()) continue;
        const extension = path.extname(entry.name).toLowerCase();
        const type = BOOK_EBOOK_EXTENSIONS.has(extension) ? "ebook" : BOOK_AUDIO_EXTENSIONS.has(extension) ? "audiobook" : "";
        if (type) discoveredFiles.push({ root, absolutePath, name: entry.name, extension, type });
      }
    }
  }
  if (!discoveredFiles.length) return existingLibrary || {};

  let matches = {};
  try { if (typeof readMetadataMatches === "function") matches = readMetadataMatches(); }
  catch { return existingLibrary; }
  const output = require("./src/server/book-library-scan.cjs").buildBookLibrary(discoveredFiles, existingLibrary, matches);
  const folderCounts = new Map();
  for (const book of Object.values(output)) folderCounts.set(book.folderPath, (folderCounts.get(book.folderPath) || 0) + 1);
  for (const book of Object.values(output)) {
    if (book.poster || book.cover) continue;
    const folder = book.folderPath;
    if (!folder) continue;
    if (folderCounts.get(folder) !== 1) continue;
    book.poster = ["cover.jpg", "cover.jpeg", "cover.png", "poster.jpg", "poster.png"]
      .map(name => path.join(folder, name)).find(candidate => fs.existsSync(candidate)) || "";
  }
  nestedBooksLibraryCache = { expiresAt: Date.now() + 30000, library: output };
  return output;
}


function buildLiveMediaIndex() {
  const indexPath = path.join(dataDir, "media-index.json");
  const index = readJsonFile(indexPath, {});
  const libraries = {
    ...(index.libraries || {}),
  };
  // Also protect existing installations before the first post-upgrade rescan.
  for (const library of ["movies", "tv"]) {
    for (const item of Object.values(libraries[library] || {})) {
      if (!Array.isArray(item?.files)) continue;
      const safe = item.files.filter(file => !downloadGuard.blockedFile(file));
      if (safe.length === item.files.length) continue;
      item.files = safe;
      if (item.counts) item.counts.total = safe.length;
    }
  }
  libraries.books = scanNestedBooksLibrary(libraries.books || {});

  for (const libraryType of [
    "personal",
    "performers",
    "celebrities",
  ]) {
    const combined = {
      ...(libraries[libraryType] || {}),
    };

    for (const row of listAdultProfileDirs(libraryType)) {
      const id =
        row.folderName ||
        slugifyAdultProfileName(row.name || "");
      if (!id) continue;

      const metadataPath = path.join(
        row.profileDir,
        "metadata.json"
      );
      const metadata =
        row.file && typeof row.file === "object"
          ? row.file
          : row.metadata || {};

      const existing = combined[id] || {};

      combined[id] = mergeProfileRecords(
        {
          ...existing,
          ...metadata,
          id,
          name:
            metadata.name ||
            existing.name ||
            row.name ||
            id,
          title:
            metadata.title ||
            metadata.name ||
            existing.title ||
            existing.name ||
            row.name ||
            id,
          library: libraryType,
          profileDir: row.profileDir,
          folderPath: row.profileDir,
          sourcePath: row.profileDir,
          path: row.profileDir,
          metadataPath,
          metadataFile: metadataPath,
          poster: chooseProfilePoster(
            row.profileDir,
            metadata.poster,
            metadata.posterPath,
            metadata.image,
            metadata.thumbnail,
            existing.poster,
            existing.posterPath,
            existing.image,
            existing.thumbnail
          ),
          updatedAt:
            metadata.updatedAt ||
            metadata.metadataUpdatedAt ||
            existing.updatedAt ||
            "",
        },
        existing
      );
    }

    libraries[libraryType] =
      dedupeProfileLibrary(combined);
  }

  return {
    ...index,
    libraries,
    personal: libraries.personal || {},
    performers: libraries.performers || {},
    celebrities: libraries.celebrities || {},
    liveProfilesAt: new Date().toISOString(),
  };
}


function slugifyAdultProfileName(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "untitled";
}

function normalizeFolderList(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === "string" ? entry : entry?.path || entry?.folder || ""))
      .filter(Boolean);
  }
  if (typeof value === "string") return [value];
  if (typeof value === "object") {
    return Object.values(value)
      .map((entry) => (typeof entry === "string" ? entry : entry?.path || entry?.folder || ""))
      .filter(Boolean);
  }
  return [];
}

function getAdultProfileRootCandidates(libraryType = "personal") {
  const setupConfig = readSetupConfig();
  const mappings = setupConfig?.folderMappings || {};
  const mediaRoot = process.env.MEDIA_ROOT || "/media";
  const requestedLibrary = String(libraryType || "personal");
  const normalizedLibrary = requestedLibrary === "girls" ? "personal" : requestedLibrary;
  const roots = [
    ...normalizeFolderList(mappings[normalizedLibrary]),
    ...normalizeFolderList(mappings.adult).map((basePath) => path.join(basePath, normalizedLibrary)),
    path.join(mediaRoot, normalizedLibrary),
    path.join(mediaRoot, "adult", normalizedLibrary),
  ];

  // Legacy/private personal profiles were sometimes stored under /girls.
  // Keep that root in the lookup list so Biography/Profile Facts saves land
  // in the same folder the UI loaded instead of disappearing after refresh.
  if (["personal", "girls", "personalProfiles", "personalprofiles"].includes(requestedLibrary) || normalizedLibrary === "personal") {
    roots.push(
      ...normalizeFolderList(mappings.girls),
      ...normalizeFolderList(mappings.adult).map((basePath) => path.join(basePath, "girls")),
      path.join(mediaRoot, "girls"),
      path.join(mediaRoot, "adult", "girls")
    );
  }

  return [...new Set(roots.filter(Boolean))];
}


function listAdultProfileDirs(libraryType = "personal") {
  const roots = getAdultProfileRootCandidates(libraryType);
  const seen = new Set();
  const rows = [];

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const profileDir = path.join(root, entry.name);
      const real = fs.realpathSync.native?.(profileDir) || fs.realpathSync(profileDir);
      if (seen.has(real)) continue;
      seen.add(real);
      const file = readAdultProfileMetadataFile(profileDir);
      const metadata = file.metadata || file || {};
      rows.push({
        profileDir,
        folderName: entry.name,
        name: metadata.name || file.name || entry.name.replace(/[-_]+/g, " "),
        metadata,
        file,
      });
    }
  }

  return rows.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" }));
}

function readAdultProfileMetadataFile(profileDir) {
  const metadataPath = path.join(profileDir, "metadata.json");
  if (!fs.existsSync(metadataPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  } catch (error) {
    console.warn("Failed to read adult metadata file:", metadataPath, error.message);
    return {};
  }
}


  return { resolveCaseInsensitivePath, resolveHomesteadFilePath, normalizeProfileIdentity, profileIdentityKeys, resolveProfilePosterCandidate, discoverProfilePoster, chooseProfilePoster, mergeProfileRecords, dedupeProfileLibrary, configuredBookRoots, scanNestedBooksLibrary, buildLiveMediaIndex, slugifyAdultProfileName, normalizeFolderList, getAdultProfileRootCandidates, listAdultProfileDirs, readAdultProfileMetadataFile };
}
module.exports = {createLiveIndex};
