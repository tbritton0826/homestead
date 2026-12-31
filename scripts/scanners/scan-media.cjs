const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const guard = require("../../src/server/download-guard.cjs");

const projectRoot = path.join(__dirname, "..", "..");
const dataRoot = path.resolve(process.env.HOMESTEAD_DATA_DIR || path.join(projectRoot, "data"));
const setupConfigPath = path.join(dataRoot, "setup-config.json");
const mediaIndexPath = path.join(dataRoot, "media-index.json");
const youtubeIndexPath = path.join(dataRoot, "youtube-index.json");

const ADULT_SCAN_LIBRARIES = [
  "personal",
  "performers",
  "celebrities",
  "adultPhotos",
  "adultVideos",
];

const libraryIdAliasesForCli = {
  movie: "movies",
  movies: "movies",
  tvshow: "tv",
  tvshows: "tv",
  show: "tv",
  shows: "tv",
  tv: "tv",
  book: "books",
  books: "books",
  audiobook: "audiobooks",
  audiobooks: "audiobooks",
  music: "music",
  youtube: "youtube",
  yt: "youtube",
  photo: "photos",
  photos: "photos",
  family: "family",
  pets: "pets",
  inventory: "inventory",
  ai: "ai",
  cloud: "cloud",
  personal: "personal",
  performers: "performers",
  performer: "performers",
  celebrities: "celebrities",
  celebrity: "celebrities",
  adultphotos: "adultPhotos",
  "adult-photos": "adultPhotos",
  adultvideos: "adultVideos",
  "adult-videos": "adultVideos",
  adult: "adult",
  all: "all",
};

function splitCliList(value = "") {
  return String(value)
    .split(/[,\n;]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function getCliValues(names = []) {
  const values = [];
  const args = process.argv.slice(2);

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    for (const name of names) {
      if (arg === name && args[index + 1]) {
        values.push(...splitCliList(args[index + 1]));
      }

      if (arg.startsWith(`${name}=`)) {
        values.push(...splitCliList(arg.slice(name.length + 1)));
      }
    }
  }

  return values;
}

function hasCliFlag(names = []) {
  const args = process.argv.slice(2);
  return names.some((name) => args.includes(name));
}

function normalizeCliLibraryId(value = "") {
  const key = String(value || "")
    .trim()
    .replace(/^scan:/i, "")
    .replace(/[_\s]+/g, "-");

  const lookupKey = key.toLowerCase();
  return libraryIdAliasesForCli[lookupKey] || key;
}

function expandCliLibraries(values = []) {
  if (!values.length || hasCliFlag(["--all"])) {
    return [...libraryRoots];
  }

  const expanded = [];

  for (const value of values) {
    const normalized = normalizeCliLibraryId(value);

    if (normalized === "all") {
      expanded.push(...libraryRoots);
      continue;
    }

    if (normalized === "adult") {
      expanded.push(...ADULT_SCAN_LIBRARIES);
      continue;
    }

    expanded.push(normalized);
  }

  return Array.from(new Set(expanded)).filter((libraryId) => {
    if (libraryRoots.includes(libraryId)) return true;
    console.warn(`Unknown library requested, skipping: ${libraryId}`);
    return false;
  });
}

function getCliOptions() {
  const requestedLibraries = getCliValues(["--library", "--libraries", "-l"]);
  const requestedFolders = getCliValues(["--folder", "--folders", "-f"]);
  const targetLibraries = expandCliLibraries(requestedLibraries);

  return {
    requestedLibraries,
    requestedFolders,
    targetLibraries,
    isFullScan:
      !requestedLibraries.length &&
      !requestedFolders.length &&
      !hasCliFlag(["--library", "--libraries", "-l"]),
  };
}



function readSetupConfig() {
  if (!fs.existsSync(setupConfigPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(setupConfigPath, "utf8"));
  } catch {
    return {};
  }
}

function normalizeFolders(value, fallback) {
  const raw = value ?? fallback;

  if (Array.isArray(raw)) {
    return raw.filter(Boolean);
  }

  if (typeof raw === "string" && raw.trim()) {
    return [raw];
  }

  return [];
}

const setupConfig = readSetupConfig();

console.log("FOLDER MAPPINGS", setupConfig.folderMappings);

const mediaRoot =
  process.env.MEDIA_ROOT ||
  setupConfig.mediaRoot ||
  "/media";

const libraryPathAliases = {
  tv: ["tv", "tvshows"],
  tvshows: ["tvshows", "tv"],
  liveTV: ["liveTV", "livetv"],

  personal: ["personal", "personalProfiles"],
  performers: ["performers", "pornStars"],
  celebrities: ["celebrities"],
  adultPhotos: ["adultPhotos", "adult-photos"],
  adultVideos: ["adultVideos", "adult-videos", "videos"],
};

function normalizeMappedFolders(mapped) {
  if (!mapped) return null;

  if (Array.isArray(mapped)) {
    return mapped.filter(Boolean);
  }

  if (typeof mapped === "string") {
    return [mapped];
  }

  if (Array.isArray(mapped.paths)) {
    return mapped.paths.filter(Boolean);
  }

  if (Array.isArray(mapped.folders)) {
    return mapped.folders.filter(Boolean);
  }

  if (typeof mapped.path === "string") {
    return [mapped.path];
  }

  if (typeof mapped.folder === "string") {
    return [mapped.folder];
  }

  return null;
}

function getLibraryMapping(libraryId) {
  const adultSubLibraries = [
    "personal",
    "performers",
    "celebrities",
    "adultPhotos",
    "adultVideos",
  ];

  if (adultSubLibraries.includes(libraryId)) {
    const aliases = libraryPathAliases[libraryId] || [libraryId];

    for (const key of aliases) {
      const folders = normalizeMappedFolders(setupConfig.folderMappings?.[key]);

      if (folders?.length) {
        return folders;
      }
    }

    const adultBase =
      normalizeMappedFolders(setupConfig.folderMappings?.adult) ||
      [path.join(mediaRoot, "adult")];

    return adultBase.map((basePath) => {
      if (libraryId === "adultPhotos") return path.join(basePath, "photos");
      if (libraryId === "adultVideos") return path.join(basePath, "videos");
      return path.join(basePath, libraryId);
    });
  }

  const aliases = libraryPathAliases[libraryId] || [libraryId];

  for (const key of aliases) {
    const folders = normalizeMappedFolders(setupConfig.folderMappings?.[key]);

    if (folders?.length) {
      return folders;
    }
  }

  return [path.join(mediaRoot, libraryId)];
}

function getLibraryDir(libraryId) {
  return getLibraryMapping(libraryId);
}

function getLibraryDirs(libraryId) {
  const folders = [].concat(getLibraryDir(libraryId) || []).filter(Boolean);
  if (libraryId !== "movies" && libraryId !== "tv") return folders;

  // Match the watcher even when setup only lists legacy disk mappings.
  for (const name of [libraryId, libraryId + "-disk1"]) {
    const root = path.join(mediaRoot, name);
    if (exists(root) && !folders.some(folder => path.resolve(folder) === path.resolve(root))) {
      folders.push(root);
    }
  }
  return folders;
}

const imageExts = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif"];
const videoExts = [".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v"];
const audioExts = [".mp3", ".m4a", ".flac", ".wav", ".aac", ".ogg"];
const musicVideoExts = [".mp4", ".mkv", ".webm", ".mov"];
const ebookExts = [".epub", ".pdf", ".mobi", ".azw3"];
const audiobookExts = [".mp3", ".m4b", ".m4a", ".aac"];
const docExts = [".pdf", ".txt", ".md", ".json", ".doc", ".docx"];

const libraryRoots = [
  "personal",
  "performers",
  "celebrities",
  "adultPhotos",
  "adultVideos",
  "family",
  "pets",
  "movies",
  "tv",
  "music",
  "youtube",
  "photos",
  "books",
  "audiobooks",
  "ai",
  "inventory",
  "cloud",
];

const librarySettings = {
  books: {
    scanMode: "auto", 
    // options: "auto", "author-book", "author-series-book"
  },
  music: {
    scanMode: "auto",
    // options: "auto", "artist-song", "artist-album-song"
  },
};

function ensureDir(dir) {
  if (!exists(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function splitRelativeParts(libraryId, fullPath) {
  const resolvedFullPath = path.resolve(fullPath);
  const libraryDirs = getLibraryDirs(libraryId).map((dir) => path.resolve(dir));

  const libraryDir = libraryDirs.find((dir) =>
    resolvedFullPath === dir ||
    resolvedFullPath.startsWith(dir + path.sep)
  ) || libraryDirs[0];

  if (!libraryDir) return [];

  return path
    .relative(libraryDir, resolvedFullPath)
    .replaceAll("\\", "/")
    .split("/")
    .filter(Boolean);
}

function stripExt(filename) {
  return path.basename(filename, path.extname(filename));
}

function getBookFolderInfo(fullPath) {
  const parts = splitRelativeParts("books", fullPath);
  const parsed = require("../../src/server/book-library-scan.cjs").describeFile({name: path.basename(fullPath)});
  const folders = parts.slice(0, -1);
  const formatIndex = folders.findIndex(part => /^(?:e\s*books?|audio\s*books?|audio)$/i.test(part));
  return {
    author: parts[0] || "Unknown Author",
    title: formatIndex > 1 ? parts[formatIndex - 1] : parsed.title,
    series: parsed.series || (formatIndex > 1 ? parts.slice(1, formatIndex - 1) : folders.slice(1)).join(" / ") || null,
    seriesIndex: parsed.seriesIndex,
  };
}

function findBookArtwork(bookFiles) {
  const imageFiles = bookFiles.filter((file) => file.type === "image");

  const poster =
    imageFiles.find((file) => /poster/i.test(file.name)) ||
    imageFiles.find((file) => /cover/i.test(file.name)) ||
    imageFiles.find((file) => /folder/i.test(file.name)) ||
    imageFiles[0];

  return poster?.path || null;
}

function findBookBanner(bookFiles) {
  const imageFiles = bookFiles.filter((file) => file.type === "image");

  const banner =
    imageFiles.find((file) => /banner/i.test(file.name)) ||
    imageFiles.find((file) => /backdrop/i.test(file.name)) ||
    imageFiles.find((file) => /fanart/i.test(file.name));

  return banner?.path || null;
}

function getMusicFileInfo(fullPath) {
  const parts = splitRelativeParts("music", fullPath);
  const mode = librarySettings.music.scanMode;

  // /music/Artist/Song.mp3
  if (mode === "artist-song") {
    return {
      artist: parts[0] || "Unknown Artist",
      album: null,
      title: stripExt(parts[1] || parts.at(-1) || "Unknown Song"),
    };
  }

  // /music/Artist/Album/Song.mp3
  if (mode === "artist-album-song") {
    return {
      artist: parts[0] || "Unknown Artist",
      album: parts[1] || null,
      title: stripExt(parts[2] || parts.at(-1) || "Unknown Song"),
    };
  }

  // auto
  if (parts.length >= 3) {
    return {
      artist: parts[0],
      album: parts[1],
      title: stripExt(parts[2]),
    };
  }

  return {
    artist: parts[0] || "Unknown Artist",
    album: null,
    title: stripExt(parts[1] || parts.at(-1) || "Unknown Song"),
  };
}

function getThumbnailPath(fullPath) {
  const dir = path.dirname(fullPath);
  const base = path.basename(fullPath, path.extname(fullPath));
  return path.join(dir, "_thumbs", `${base}.webp`);
}

async function generateThumbnail(fullPath, ext) {
  // V1: skip HEIC/HEIF thumbnail generation.
  // Some Sharp/libvips builds cannot decode iPhone HEIC compression.
  return null;
}

function getThumbnailPath(fullPath) {
  const dir = path.dirname(fullPath);
  const base = path.basename(fullPath, path.extname(fullPath));
  return path.join(dir, "_thumbs", `${base}.webp`);
}

const knownVideos = new Map();
const managedPath = path.join(dataRoot,"managed-video-history.json");
const hiddenVideos = new Set();
if (fs.existsSync(managedPath)) {
  const history = JSON.parse(fs.readFileSync(managedPath,"utf8"));
  for (const item of history.items) if (item.state === "hidden") hiddenVideos.add(item.src);
}

async function walkFiles(dir, checkVideo = false) {
  if (!exists(dir)) return [];

  const results = [];

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (entry.name === "_thumbs" || entry.name === ".homestead-bin") continue;
      results.push(...await walkFiles(fullPath, checkVideo));
      continue;
    }

    if (guard.blockedName(entry.name) || (checkVideo && hiddenVideos.has(fullPath))) continue;
    const libraryId = path.relative(mediaRoot, fullPath).split(path.sep)[0];

      let parsed = null;
      
      if (libraryId === "books") {
        parsed = getBookFolderInfo(fullPath);
}

    const ext = path.extname(entry.name).toLowerCase();
    const stat = fs.statSync(fullPath);
    if (checkVideo && isVideoFile(entry.name)) {
      const old = knownVideos.get(fullPath);
      if (!old || old.size !== stat.size || old.modifiedAt !== stat.mtime.toISOString()) {
        try { if (await guard.executableHeader(fullPath)) continue; }
        catch { continue; }
      }
    }
    const thumbnail = await generateThumbnail(fullPath, ext);

results.push({
  name: entry.name,

  // browser/public path
  path: toPublicPath(fullPath),

  // real filesystem path
  sourcePath: fullPath,
      ext,
      type: getType(ext),
      thumbnail,
      parsed,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    });
  }

  return results;
}

function exists(filePath) {
  return fs.existsSync(filePath);
}

function toPublicPath(fullPath) {
  const normalizedFullPath = fullPath.replaceAll("\\", "/");
  const normalizedMediaRoot = mediaRoot.replaceAll("\\", "/");

  if (normalizedFullPath.startsWith(normalizedMediaRoot)) {
    return "/media/" + path.relative(mediaRoot, fullPath).replaceAll("\\", "/");
  }

for (const libraryId of libraryRoots) {
  const libraryDirs = getLibraryDirs(libraryId);

  for (const libraryDir of libraryDirs) {
    const normalizedLibraryDir = String(libraryDir).replaceAll("\\", "/");

    if (normalizedFullPath.startsWith(normalizedLibraryDir)) {
      return (
        `/media/${libraryId}/` +
        path.relative(libraryDir, fullPath).replaceAll("\\", "/")
      );
    }
  }
}

  return normalizedFullPath;
}

function getType(ext) {
  if (imageExts.includes(ext)) return "image";
  if (videoExts.includes(ext)) return "video";
  if (ebookExts.includes(ext)) return "ebook";
  if (audiobookExts.includes(ext)) return "audiobook";
  if (audioExts.includes(ext)) return "audio";
  if (musicVideoExts.includes(ext)) return "musicvideo";
  if (docExts.includes(ext)) return "document";
  return "file";
}

function isImageFile(fileName) {
  return getType(path.extname(fileName).toLowerCase()) === "image";
}

function isVideoFile(fileName) {
  return getType(path.extname(fileName).toLowerCase()) === "video";
}

function readJsonIfExists(filePath) {
  if (!exists(filePath)) return null;

  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    console.warn("Invalid JSON:", filePath);
    return null;
  }
}

function extractLibraryIdentityYear(value = "") {
  const text = String(value || "");
  return text.match(/[([]\s*((?:19|20)\d{2})\s*[)\]]/)?.[1]
    || text.match(/(?:^|[\s._-])((?:19|20)\d{2})(?:$|[\s._-])/)?.[1]
    || "";
}

function stripLibraryIdentityYear(value = "") {
  return String(value || "")
    .replace(/[([]\s*(?:19|20)\d{2}\s*[)\]]/g, " ")
    .replace(/(?:^|[\s._-])(?:19|20)\d{2}(?=$|[\s._-])/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeLibraryItemKey(libraryId, value) {
  // movie-folder-identity-v2
  // A movie folder is the title identity boundary. Preserve title numbers and
  // release years (for example Wonder Woman 1984 (2020)); filename quality
  // tokens are handled inside the folder as alternate files, not identities.
  if (libraryId === "movies") {
    return String(value || "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/&/g, "and")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || String(value || "unknown").toLowerCase();
  }
  const identityYear = extractLibraryIdentityYear(value);
  const raw = String(value || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[([]\s*(?:19|20)\d{2}\s*[)\]]/g, "")
    .replace(/(?:^|[\s._-])(?:19|20)\d{2}(?=$|[\s._-])/g, " ")
    .replace(/\b(1080p|720p|2160p|4k|uhd|hdr|dv|bluray|web[- .]?dl|webrip|brrip|x264|x265|h264|h265)\b/gi, "")
    .trim();

  const normalized = raw
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || String(value || "unknown").toLowerCase();

  // A remake is a distinct TV library entity, not another folder for the
  // original series (for example Charmed 1998 and Charmed 2018).
  return libraryId === "tv" && identityYear ? `${normalized}-${identityYear}` : normalized;
}

function uniqueByPath(files = []) {
  const seen = new Set();
  const out = [];

  for (const file of files.filter(Boolean)) {
    const key = file.sourcePath || file.path || file.name;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(file);
  }

  return out;
}

function mergeCounts(a = {}, b = {}) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  const merged = {};

  for (const key of keys) {
    merged[key] = (Number(a?.[key]) || 0) + (Number(b?.[key]) || 0);
  }

  return merged;
}

function preferValue(existing, incoming) {
  return existing ?? incoming ?? null;
}

function mergeScannedEntities(existing, incoming) {
  if (!existing) {
    return {
      ...incoming,
      sourcePaths: uniqueByPath([
        ...(incoming.sourcePaths || []).map((sourcePath) => ({ sourcePath })),
        incoming.sourcePath ? { sourcePath: incoming.sourcePath } : null,
      ]).map((item) => item.sourcePath),
      mergedFrom: incoming.sourcePath ? [incoming.sourcePath] : [],
    };
  }

  const files = uniqueByPath([...(existing.files || []), ...(incoming.files || [])]);
  const sourcePaths = Array.from(
    new Set([
      ...(existing.sourcePaths || []),
      ...(incoming.sourcePaths || []),
      existing.sourcePath,
      incoming.sourcePath,
    ].filter(Boolean))
  );

  return {
    ...existing,
    ...incoming,
    name: existing.name || incoming.name,
    title: existing.title || incoming.title,
    metadata: {
      ...(incoming.metadata || {}),
      ...(existing.metadata || {}),
    },
    relationships: {
      ...(incoming.relationships || {}),
      ...(existing.relationships || {}),
    },
    status: existing.status || incoming.status || null,
    poster: preferValue(existing.poster, incoming.poster),
    banner: preferValue(existing.banner, incoming.banner),
    trailer: preferValue(existing.trailer, incoming.trailer),
    theme: preferValue(existing.theme, incoming.theme),
    logo: preferValue(existing.logo, incoming.logo),
    bio: preferValue(existing.bio, incoming.bio),
    timeline: preferValue(existing.timeline, incoming.timeline),
    files,
    counts: mergeCounts(existing.counts, incoming.counts),
    itemCount:
      (Number(existing.itemCount) || Number(existing.counts?.total) || 0) +
      (Number(incoming.itemCount) || Number(incoming.counts?.total) || 0),
    sourcePath: existing.sourcePath || incoming.sourcePath || null,
    sourcePaths,
    mergedFrom: sourcePaths,
  };
}

async function scanEntityFolder(libraryId, entityId, entityDir) {
  const metadataPath = path.join(entityDir, "metadata.json");
  const bioPath = path.join(entityDir, "bio.md");
  const timelinePath = path.join(entityDir, "timeline.json");

  const metadataFile = readJsonIfExists(metadataPath) || {};

const metadata = {
  ...(metadataFile.metadata || {}),
};

const relationships = metadataFile.relationships || {};
const status = metadataFile.status || metadata.relationshipStatus || null;

  const posterCandidates = [
    "poster.jpg",
    "poster.jpeg",
    "poster.png",
    "poster.webp",

    "folder.jpg",
    "folder.jpeg",
    "folder.png",
    "folder.webp",

    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "cover.webp",

    "poster.heic",
    "poster.heif",
  ];

  const bannerCandidates = [
    "banner.jpg",
    "banner.jpeg",
    "banner.png",
    "banner.webp",
    "backdrop.jpg",
    "backdrop.jpeg",
    "backdrop.png",
    "backdrop.webp",
    "fanart.jpg",
    "fanart.jpeg",
    "fanart.png",
    "fanart.webp",
    "banner.heic",
    "banner.heif",
  ];

  const trailerCandidates = [
    "trailer.mp4",
    "trailer.webm",
    "trailer.mkv",
    "theme.mp4",
  ];

  const themeCandidates = [
    "theme.mp3",
    "theme.flac",
    "theme.m4a",
    "theme.ogg",
  ];

  const logoCandidates = [
    "logo.png",
    "logo.webp",
    "clearlogo.png",
    "clearlogo.webp",
  ];

  const selectedPoster = require("../../src/server/profile-import-artwork.cjs").selectedProfileArtwork(entityDir, metadataFile);
  const posterFile = selectedPoster?.relative || posterCandidates.find((file) =>
    exists(path.join(entityDir, file))
  );

  const bannerFile = bannerCandidates.find((file) =>
    exists(path.join(entityDir, file))
  );

  const trailerFile = trailerCandidates.find((file) =>
    exists(path.join(entityDir, file))
  );

  const themeFile = themeCandidates.find((file) =>
    exists(path.join(entityDir, file))
  );

  const logoFile = logoCandidates.find((file) =>
    exists(path.join(entityDir, file))
  );

  const allFiles = (await walkFiles(entityDir, ["tv","movies"].includes(libraryId))).filter((file) => {
    if (["movies", "tv"].includes(libraryId) && guard.blockedFile(file)) return false;
    const lower = file.name.toLowerCase();
    const isNestedAlbumArtwork = libraryId === "music" &&
      path.dirname(String(file.sourcePath || "")) !== path.resolve(entityDir) &&
      /^(?:cover|folder|front|album|albumart)\.(?:jpe?g|png|webp)$/i.test(lower);

    // Artist-level cover files are represented by entity.poster above, while
    // album-folder covers must stay in the file index so every album and song
    // can reuse its own local art.
    if (isNestedAlbumArtwork) return true;

    return ![
      "metadata.json",
      "timeline.json",
      "bio.md",

      "poster.jpg",
      "poster.jpeg",
      "poster.png",
      "poster.webp",
      "poster.heic",
      "poster.heif",

      "folder.jpg",
      "folder.jpeg",
      "folder.png",
      "folder.webp",

      "cover.jpg",
      "cover.jpeg",
      "cover.png",
      "cover.webp",

      "banner.jpg",
      "banner.jpeg",
      "banner.png",
      "banner.webp",
      "banner.heic",
      "banner.heif",

      "backdrop.jpg",
      "backdrop.jpeg",
      "backdrop.png",
      "backdrop.webp",

      "fanart.jpg",
      "fanart.jpeg",
      "fanart.png",
      "fanart.webp",

      "trailer.mp4",
      "trailer.webm",
      "trailer.mkv",
      "theme.mp4",

      "theme.mp3",
      "theme.flac",
      "theme.m4a",
      "theme.ogg",

      "logo.png",
      "logo.webp",
      "clearlogo.png",
      "clearlogo.webp",
    ].includes(lower);
  });

  return {
    id: entityId,
    library: libraryId,
    path: toPublicPath(entityDir),
    sourcePath: entityDir,
    sourcePaths: [entityDir],
    name:
      metadata?.name ||
      entityId
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" "),
    metadata,
relationships,
status,
    poster: selectedPoster
      ? "/api/file?path=" + encodeURIComponent(selectedPoster.file) + "&v=" + encodeURIComponent(selectedPoster.revision)
      : posterFile ? toPublicPath(path.join(entityDir, posterFile)) : null,
    banner: bannerFile ? toPublicPath(path.join(entityDir, bannerFile)) : null,
    trailer: trailerFile ? toPublicPath(path.join(entityDir, trailerFile)) : null,
    theme: themeFile ? toPublicPath(path.join(entityDir, themeFile)) : null,
    logo: logoFile ? toPublicPath(path.join(entityDir, logoFile)) : null,
    bio: exists(bioPath) ? `/media/${libraryId}/${entityId}/bio.md` : null,
    timeline: exists(timelinePath)
      ? `/media/${libraryId}/${entityId}/timeline.json`
      : null,
    files: allFiles,
    counts: {
      images: allFiles.filter((file) => file.type === "image").length,
      videos: allFiles.filter((file) => file.type === "video").length,
      ebooks: allFiles.filter((file) => file.type === "ebook").length,
      audiobooks: allFiles.filter((file) => file.type === "audiobook").length,
      audio: allFiles.filter(
        (file) => file.type === "audio" || file.type === "audiobook"
      ).length,
      documents: allFiles.filter((file) => file.type === "document").length,
      total: allFiles.length,
    },
  };
}

async function scanPhotoCollectionFolder(libraryId, collectionId, collectionDir) {
  const metadataPath = path.join(collectionDir, "metadata.json");
  const metadataFile = readJsonIfExists(metadataPath) || {};

  const allFiles = (await walkFiles(collectionDir)).filter((file) => {
    const lower = file.name.toLowerCase();

    return ![
      "metadata.json",
      "poster.jpg",
      "poster.jpeg",
      "poster.png",
      "poster.webp",
      "folder.jpg",
      "folder.jpeg",
      "folder.png",
      "folder.webp",
      "cover.jpg",
      "cover.jpeg",
      "cover.png",
      "cover.webp",
    ].includes(lower);
  });

  const imageFiles = allFiles.filter((file) => file.type === "image");
  const videoFiles = allFiles.filter((file) => file.type === "video");

  const coverCandidates = [
    "poster.jpg",
    "poster.jpeg",
    "poster.png",
    "poster.webp",
    "folder.jpg",
    "folder.jpeg",
    "folder.png",
    "folder.webp",
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "cover.webp",
  ];

  const coverFile = coverCandidates.find((file) =>
    exists(path.join(collectionDir, file))
  );

  const firstImage = imageFiles[0]?.path || null;
const firstVideo = videoFiles[0]?.path || null;
const fallbackCover = firstImage || firstVideo;

  return {
    id: collectionId,
    library: libraryId,
    type:
  libraryId === "adultVideos"
    ? "adult-video-collection"
    : "adult-photo-collection",
    name:
      metadataFile.name ||
      collectionId
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" "),
    title:
      metadataFile.title ||
      metadataFile.name ||
      collectionId
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" "),
    path: toPublicPath(collectionDir),
    sourcePath: collectionDir,
poster: coverFile ? toPublicPath(path.join(collectionDir, coverFile)) : fallbackCover,
coverImage: coverFile ? toPublicPath(path.join(collectionDir, coverFile)) : fallbackCover,
    hidden: metadataFile.hidden || false,
    linkedProfileIds: metadataFile.linkedProfileIds || [],
    metadata: metadataFile.metadata || {},
    files: allFiles,
    counts: {
      images: imageFiles.length,
      videos: videoFiles.length,
      total: allFiles.length,
    },
    itemCount: allFiles.length,
  };
}

async function scanLibrary(libraryId, overrideFolder = null, selectedKeys = null) {
const libraryDirs = overrideFolder
  ? [overrideFolder]
  : getLibraryDirs(libraryId);

  const entities = {};

  if (libraryId === "pets") {
    // Use the live catalog for rebuilds too; shared folders never become profiles.
    const { createPetProfiles } = require("../../src/server/pet-profiles.cjs");
    for (const pet of createPetProfiles({ roots: () => libraryDirs }).list()) {
      entities[pet.id] = { ...pet, library: "pets", folderName: pet.id, path: toPublicPath(pet.sourcePath),
        poster: pet.poster ? toPublicPath(pet.poster) : undefined, banner: pet.banner ? toPublicPath(pet.banner) : undefined,
        files: pet.files.map(file => ({ ...file, sourcePath: file.sourcePath || file.path, path: toPublicPath(file.path) })),
        itemCount: pet.files.length, counts: { images: pet.files.filter(file => file.type === "image").length, total: pet.files.length } };
    }
    return entities;
  }

  for (const libraryDir of libraryDirs) {
    console.log("SCANNING", libraryId, "->", libraryDir);

    if (!fs.existsSync(libraryDir)) {
  console.warn("MISSING PATH:", libraryId, "->", libraryDir);
  continue;
}

const entries = fs.readdirSync(libraryDir, { withFileTypes: true });

console.log(
  "FOUND ENTRIES:",
  libraryId,
  libraryDir,
  entries.length,
  entries.slice(0, 10).map((entry) => entry.name)
);

const entityDirs = entries.filter((entry) => entry.isDirectory() &&
  (!selectedKeys || selectedKeys.has(normalizeLibraryItemKey(libraryId, entry.name))));

if (libraryId === "adultPhotos" || libraryId === "adultVideos") {
  const mediaType = libraryId === "adultPhotos" ? "image" : "video";
  const isMatchingFile =
    libraryId === "adultPhotos" ? isImageFile : isVideoFile;

  const directFiles = entries.filter(
    (entry) => entry.isFile() && isMatchingFile(entry.name)
  );
  
  console.log(
  "DIRECT FILE DEBUG:",
  libraryId,
  entries.map((entry) => ({
    name: entry.name,
    isFile: entry.isFile(),
    ext: path.extname(entry.name).toLowerCase(),
    type: getType(path.extname(entry.name).toLowerCase()),
    matches: isMatchingFile(entry.name),
  }))
);

  if (directFiles.length) {
    const unsortedId = "_unsorted";

    entities[unsortedId] = {
      id: unsortedId,
      library: libraryId,
      type:
        libraryId === "adultPhotos"
          ? "adult-photo-album"
          : "adult-video-collection",
      name:
        libraryId === "adultPhotos"
          ? "Unsorted Photos"
          : "Unsorted Videos",
      title:
        libraryId === "adultPhotos"
          ? "Unsorted Photos"
          : "Unsorted Videos",
      path: toPublicPath(libraryDir),
      sourcePath: libraryDir,
      hidden: false,
      files: directFiles.map((entry) => {
        const filePath = path.join(libraryDir, entry.name);

        return {
          name: entry.name,
          path: toPublicPath(filePath),
          sourcePath: filePath,
          type: mediaType,
        };
      }),
      counts: {
        images: libraryId === "adultPhotos" ? directFiles.length : 0,
        videos: libraryId === "adultVideos" ? directFiles.length : 0,
        total: directFiles.length,
      },
      itemCount: directFiles.length,
    };
  }
}

console.log(
  "FOUND FOLDERS:",
  libraryId,
  libraryDir,
  entityDirs.length,
  entityDirs.slice(0, 10).map((entry) => entry.name)
);

    for (const entry of entityDirs) {
const entityPath = path.join(libraryDir, entry.name);

const scannedEntity =
  libraryId === "adultPhotos" || libraryId === "adultVideos"
    ? await scanPhotoCollectionFolder(libraryId, entry.name, entityPath)
    : await scanEntityFolder(libraryId, entry.name, entityPath);

if (["movies","tv"].includes(libraryId) && !scannedEntity.files.some(f=>f.type==="video")) continue;
const mergeKey = normalizeLibraryItemKey(libraryId, entry.name);
scannedEntity.id = entities[mergeKey]?.id || mergeKey;
scannedEntity.folderName = entry.name;
if (libraryId === "tv") {
  scannedEntity.libraryKey = `tv:${mergeKey}`;
  scannedEntity.folderYear = extractLibraryIdentityYear(entry.name);
  scannedEntity.displayTitle = stripLibraryIdentityYear(entry.name) || entry.name;
  scannedEntity.metadata = {
    ...(scannedEntity.metadata || {}),
    folderYear: scannedEntity.folderYear,
    libraryKey: scannedEntity.libraryKey,
  };
}
if (libraryId === "movies") {
  scannedEntity.libraryKey = `movies:${mergeKey}`;
  scannedEntity.folderYear = extractLibraryIdentityYear(entry.name);
  scannedEntity.displayTitle = stripLibraryIdentityYear(entry.name) || entry.name;
  scannedEntity.metadata = {
    ...(scannedEntity.metadata || {}),
    folderYear: scannedEntity.folderYear,
    libraryKey: scannedEntity.libraryKey,
    sourceFolderName: entry.name,
  };
}
scannedEntity.folderNames = Array.from(
  new Set([...(entities[mergeKey]?.folderNames || []), entry.name])
);

entities[mergeKey] = mergeScannedEntities(entities[mergeKey], scannedEntity);
    }
  }

  return entities;
}


function cleanYouTubeArchiveTitle(value = "") {
  return String(value || "")
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(/\.(mkv|mp4|m4v|mov|avi|webm)$/i, "")
    .replace(/^\s*\[(?:[^\]]+)\]\s*/, "")
    .replace(/^\s*S\d{1,3}E\d{1,4}\s*[-–:·]?\s*/i, "")
    .replace(/^\s*(?:episode|ep)\s*\d+\s*[-–:·]?\s*/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function existingYouTubeSidecar(video = {}) {
  const sourcePath = String(video.sourcePath || video.path || video.publicPath || video.file || "").replace(/^file:\/\//i, "");
  if (!sourcePath || !fs.existsSync(sourcePath)) return "";
  const directory = path.dirname(sourcePath);
  const stem = path.basename(sourcePath, path.extname(sourcePath));
  const videoId = String(video.youtubeId || video.videoId || video.metadata?.youtubeId || "").trim();
  const names = [
    `${stem}.jpg`, `${stem}.jpeg`, `${stem}.png`, `${stem}.webp`,
    videoId && `${videoId}.jpg`, videoId && `${videoId}.webp`,
    "thumbnail.jpg", "thumbnail.webp", "episode-thumbnail.jpg", "episode-thumbnail.webp",
  ].filter(Boolean);
  return names.map((name) => path.join(directory, name)).find((candidate) => fs.existsSync(candidate)) || "";
}

function normalizeYouTubeVideo(video = {}, creator = {}) {
  const metadata = video.metadata && typeof video.metadata === "object" ? video.metadata : {};
  const rawTitle = metadata.title || video.title || video.name || video.filename || video.file || "Untitled video";
  const cleanTitle = cleanYouTubeArchiveTitle(rawTitle) || cleanYouTubeArchiveTitle(video.filename || video.file) || "Untitled video";
  const thumbnail = [
    video.thumb,
    video.thumbnail,
    video.thumbnailUrl,
    video.thumbnailPath,
    video.sidecarThumbnail,
    metadata.thumb,
    metadata.thumbnail,
    metadata.thumbnailUrl,
    metadata.vid_thumb_url,
    existingYouTubeSidecar(video),
  ].find((value) => String(value || "").trim()) || "";
  const releaseDate = [
    video.releaseDate,
    video.publishedAt,
    video.uploadDate,
    video.date,
    metadata.releaseDate,
    metadata.publishedAt,
    metadata.published,
    metadata.uploadDate,
  ].find((value) => String(value || "").trim()) || "";
  return {
    ...video,
    title: cleanTitle,
    displayTitle: cleanTitle,
    creatorId: video.creatorId || creator.id || "",
    creatorName: video.creatorName || creator.name || creator.title || "",
    thumb: thumbnail,
    thumbnail,
    releaseDate,
    publishedAt: video.publishedAt || metadata.publishedAt || metadata.published || releaseDate,
    metadata,
  };
}

function findYouTubeCreatorArtwork(creator = {}, videos = [], kind = "poster") {
  const direct = kind === "banner"
    ? [creator.banner, creator.backdrop, creator.metadata?.banner, creator.metadata?.channel_banner_url]
    : [creator.poster, creator.thumbnail, creator.thumb, creator.metadata?.poster, creator.metadata?.thumbnail, creator.metadata?.channel_thumb_url];
  const saved = direct.find((value) => String(value || "").trim());
  if (saved) return saved;
  const firstPath = String(videos[0]?.sourcePath || videos[0]?.path || videos[0]?.file || "").replace(/^file:\/\//i, "");
  if (!firstPath) return null;
  let directory = path.dirname(firstPath);
  const candidates = kind === "banner"
    ? ["banner.jpg", "banner.jpeg", "banner.png", "banner.webp", "channel-banner.jpg", "channel-banner.webp"]
    : ["poster.jpg", "poster.jpeg", "poster.png", "poster.webp", "channel.jpg", "channel.webp", "avatar.jpg", "avatar.webp"];
  for (let depth = 0; depth < 6; depth += 1) {
    const found = candidates.map((name) => path.join(directory, name)).find((candidate) => fs.existsSync(candidate));
    if (found) return found;
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

function normalizeYouTubeCreatorFromIndex(creatorId, creator = {}) {
  const rawVideos = Array.isArray(creator.videos) ? creator.videos : [];
  const videos = rawVideos.map((video) => normalizeYouTubeVideo(video, { ...creator, id: creator.id || creatorId }));
  const videoCount = Number(creator.videoCount) || videos.length || 0;

  return {
    id: creator.id || creatorId,
    library: "youtube",
    type: "youtube-creator",
    name: creator.name || creator.title || creatorId,
    title: creator.title || creator.name || creatorId,
    description: creator.description || creator.metadata?.description || "",
    poster: findYouTubeCreatorArtwork(creator, videos, "poster"),
    banner: findYouTubeCreatorArtwork(creator, videos, "banner"),
    channelId: creator.channelId || creator.channel_id || creator.metadata?.channelId || creator.metadata?.channel_id || "",
    youtubeUrl: creator.youtubeUrl || creator.channel_url || creator.metadata?.youtubeUrl || creator.metadata?.channel_url || "",
    metadata: creator.metadata || {},
    videos,
    videoCount,
    files: videos,
    counts: {
      images: 0,
      videos: videoCount,
      total: videoCount,
    },
    itemCount: videoCount,
  };
}

function scanYouTubeFromDedicatedIndex() {
  const youtubeIndex = readJsonIfExists(youtubeIndexPath);
  const creators = youtubeIndex?.creators || null;

  if (!creators || typeof creators !== "object") {
    return null;
  }

  return Object.fromEntries(
    Object.entries(creators).map(([creatorId, creator]) => [
      normalizeLibraryItemKey("youtube", creatorId),
      normalizeYouTubeCreatorFromIndex(creatorId, creator),
    ])
  );
}

async function scanAllLibraries() {
  const index = {
    generatedAt: new Date().toISOString(),
    libraries: {},
  };

  for (const libraryId of libraryRoots) {
    if (libraryId === "books") {
      index.libraries[libraryId] = await scanBooksLibrary();
      continue;
    }

    if (libraryId === "youtube") {
      const dedicatedYouTubeIndex = scanYouTubeFromDedicatedIndex();

      if (dedicatedYouTubeIndex) {
        index.libraries[libraryId] = dedicatedYouTubeIndex;
        continue;
      }
    }

    // Always let scanLibrary/getLibraryDirs handle mappings and aliases.
    index.libraries[libraryId] = await scanLibrary(libraryId);
  }

  index.personal = Object.fromEntries(
    Object.entries(index.libraries.personal || {}).map(([id, entity]) => [
      id,
      entity.files || [],
    ])
  );

  return index;
}

async function scanBooksLibrary(overrideFolders = null) {
  const bookDirs = overrideFolders?.length ? overrideFolders : [...new Set([
    ...getLibraryDirs("books"),
    ...(normalizeMappedFolders(setupConfig.folderMappings?.ebooks) || []),
    ...(normalizeMappedFolders(setupConfig.folderMappings?.audiobooks) || []),
  ])];
  const files = [];
  for (const root of bookDirs) {
    if (!exists(root)) continue;
    files.push(...(await walkFiles(root)).filter(file => /\.(?:epub|pdf|mobi|azw3?|cbz|cbr|mp3|m4b|m4a|flac|aac|ogg|wav)$/i.test(file.name))
      .map(file => ({...file, root, absolutePath: file.sourcePath, type: /\.(?:epub|pdf|mobi|azw3?|cbz|cbr)$/i.test(file.name) ? "ebook" : "audiobook"})));
  }
  const index = readJsonIfExists(mediaIndexPath);
  const matchPath = path.join(dataRoot, "metadata-matches.json");
  const matches = readJsonIfExists(matchPath);
  if ((exists(mediaIndexPath) && !index) || (exists(matchPath) && (!matches || typeof matches !== "object" || Array.isArray(matches)))) throw new Error("Existing book index/matches could not be read. Original files have been preserved.");
  const existing = index?.libraries?.books || {};
  return require("../../src/server/book-library-scan.cjs").buildBookLibrary(files, existing, matches || {});
}


async function scanLibraryWithFolders(libraryId, overrideFolders = [], selectedKeys = null) {
  if (!overrideFolders?.length) {
    if (libraryId === "books") {
      return await scanBooksLibrary();
    }

    if (libraryId === "youtube") {
      const dedicatedYouTubeIndex = scanYouTubeFromDedicatedIndex();
      if (dedicatedYouTubeIndex) return dedicatedYouTubeIndex;
    }

    return await scanLibrary(libraryId, null, selectedKeys);
  }

  const merged = {};

  for (const folder of overrideFolders) {
    const scanned =
      libraryId === "books"
        ? await scanBooksLibrary([folder])
        : await scanLibrary(libraryId, folder, selectedKeys);

    for (const [id, entity] of Object.entries(scanned || {})) {
      merged[id] = mergeScannedEntities(merged[id], entity);
    }
  }

  return merged;
}

function preserveItemTimestamps(existingLibrary = {}, scannedLibrary = {}, now = new Date().toISOString()) {
  const output = {};

  for (const [id, item] of Object.entries(scannedLibrary || {})) {
    const existing = existingLibrary?.[id] || null;

    const fileIdentity = (file) => String(file?.sourcePath || file?.path || file?.name || "").replaceAll("\\", "/");
    const previousFiles = new Map(Object.values(existing?.files || {}).map((file) => [fileIdentity(file), file]));
    const files = Array.isArray(item.files) ? item.files.map((file) => {
      const previous = previousFiles.get(fileIdentity(file));
      return { ...file, addedAt: previous?.addedAt || (previous ? existing?.addedAt || existing?.createdAt || previous.modifiedAt || now : now) };
    }) : item.files;
    output[id] = {
      ...item,
      ...(files ? { files } : {}),
      addedAt: existing?.addedAt || existing?.createdAt || now,
      createdAt: existing?.createdAt || existing?.addedAt || now,
      updatedAt: now,
      lastScannedAt: now,
    };
  }

  return output;
}

function getScanSummary(libraryId, existingLibrary = {}, scannedLibrary = {}, overrideFolders = [], now = new Date().toISOString()) {
  const existingIds = new Set(Object.keys(existingLibrary || {}));
  const scannedIds = Object.keys(scannedLibrary || {});
  const newIds = scannedIds.filter((id) => !existingIds.has(id));
  const removedIds = Array.from(existingIds).filter((id) => !scannedLibrary?.[id]);

  return {
    libraryId,
    completedAt: now,
    folders: overrideFolders?.length ? overrideFolders : getLibraryDirs(libraryId),
    itemCount: scannedIds.length,
    newItemCount: newIds.length,
    removedItemCount: removedIds.length,
    newIds,
    removedIds,
  };
}

async function scanSelectedLibraries() {
  const now = new Date().toISOString();
  const options = getCliOptions();
  const existingIndex = readJsonIfExists(mediaIndexPath) || {};
  const targetLibraries = options.targetLibraries.length ? options.targetLibraries : [...libraryRoots];

  // Reuse existing size/mtime evidence so a new episode doesn't spin up
  // every disk to inspect thousands of unchanged video headers.
  knownVideos.clear();
  for (const library of ["movies","tv"]) {
    if (!targetLibraries.includes(library)) continue;
    for (const item of Object.values(existingIndex.libraries?.[library] || {})) {
      for (const file of Object.values(item.files || {})) {
        if (file.sourcePath) knownVideos.set(file.sourcePath, file);
      }
    }
  }

  const isBulkScan =
    options.isFullScan ||
    targetLibraries.length === libraryRoots.length && !options.requestedFolders.length;

  const index = isBulkScan
    ? {
        generatedAt: now,
        libraries: {},
        scanHistory: {},
      }
    : {
        ...existingIndex,
        generatedAt: now,
        libraries: {
          ...(existingIndex.libraries || {}),
        },
        scanHistory: {
          ...(existingIndex.scanHistory || {}),
        },
      };

  const folderOverride =
    options.requestedFolders.length && targetLibraries.length === 1
      ? options.requestedFolders
      : [];

  if (options.requestedFolders.length && targetLibraries.length !== 1) {
    console.warn("--folder/--folders can only be used with a single --library target. Ignoring folder override.");
  }

  for (const libraryId of targetLibraries) {
    const existingLibrary = existingIndex.libraries?.[libraryId] || {};
    const video = libraryId === "movies" || libraryId === "tv";
    const batch = process.argv.slice(2).find(arg => arg.startsWith("--watch-titles="));
    let keys = null;
    if (video && batch && Object.keys(existingLibrary).length) {
      const names = JSON.parse(Buffer.from(batch.split("=")[1], "base64url").toString());
      if (!Array.isArray(names) || !names.length || names.some(name =>
        typeof name !== "string" || !name || /[/\\\0]/.test(name) || name === "." || name === "..")) {
        throw new Error("Invalid watcher folder");
      }
      // Rebuild all copies of a changed title across disks, never an arbitrary supplied path.
      keys = new Set(names.map(name => normalizeLibraryItemKey(libraryId, name)));
    }
    const allowEmpty = process.argv.slice(2).includes("--allow-empty");
    if (video && !allowEmpty) {
      const roots = new Set((folderOverride.length ? folderOverride : getLibraryDirs(libraryId)).map(dir => path.resolve(dir)));
      const checked = new Set();
      for (const [id, item] of Object.entries(existingLibrary)) {
        if (keys && !keys.has(id)) continue;
        for (const source of item.sourcePaths || [item.sourcePath]) {
          if (typeof source !== "string" || !path.isAbsolute(source)) continue;
          const root = path.dirname(source);
          if (checked.has(root)) continue;
          checked.add(root);
          if (!roots.has(root) || !exists(root) || !fs.readdirSync(root, {withFileTypes:true}).some(entry => entry.isDirectory())) {
            throw new Error("Previous index preserved. Check unavailable or empty media root: " + root);
          }
        }
      }
    }
    const scanned = await scanLibraryWithFolders(libraryId, folderOverride, keys);
    const stamped = preserveItemTimestamps(existingLibrary, scanned, now);
    if (keys) {
      for (const [id, item] of Object.entries(existingLibrary)) {
        if (!keys.has(id)) stamped[id] = item;
      }
    }
    if (video && Object.keys(existingLibrary).length && !Object.keys(stamped).length && !allowEmpty && !(keys && process.argv.includes("--managed-change"))) {
      throw new Error('Empty scan. Previous index preserved. Check mounts and folder mappings. Use --allow-empty only to intentionally clear the library.');
    }

    index.libraries[libraryId] = stamped;
    index.scanHistory[libraryId] = getScanSummary(
      libraryId,
      existingLibrary,
      stamped,
      folderOverride,
      now
    );
  }

  index.personal = Object.fromEntries(
    Object.entries(index.libraries?.personal || {}).map(([id, entity]) => [
      id,
      entity.files || [],
    ])
  );

  return { index, targetLibraries };
}

module.exports = {
  scanLibrary,
  extractLibraryIdentityYear,
  stripLibraryIdentityYear,
  normalizeLibraryItemKey,
  cleanYouTubeArchiveTitle,
  normalizeYouTubeVideo,
};

if (require.main === module) {
  (async () => {
    const { index, targetLibraries } = await scanSelectedLibraries();

    fs.mkdirSync(dataRoot, { recursive: true });

    fs.writeFileSync(
      mediaIndexPath,
      JSON.stringify(index, null, 2)
    );

    console.log("Media index generated:");
    console.log(mediaIndexPath);

    for (const libraryId of targetLibraries) {
      const count = Object.keys(index.libraries?.[libraryId] || {}).length;
      const summary = index.scanHistory?.[libraryId];
      console.log(
        `${libraryId}: ${count} item(s)` +
        (summary ? `, ${summary.newItemCount} new, ${summary.removedItemCount} removed` : "")
      );
    }
  })();
}
