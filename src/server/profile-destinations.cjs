const crypto = require('node:crypto');
const path = require('node:path');

// Keys are the only values accepted from a client. Directory names stay server-side.
const choices = [
  ['photo', 'Photos', 'photos', 'photos'],
  ['nude', 'Nudes', 'nude', 'nudes'],
  ['keepsakes', 'Keepsakes', 'keepsakes', 'keepsakes', true],
  ['places', 'Places', 'places', 'places', true],
  ['documents', 'Documents', 'documents', 'documents', true],
  ['private', 'Private Archive', 'pedofile', 'pedofile', true],
  ['sexPhoto', 'Sex', 'sex', 'sex/photos', true],
  ['ai', 'AI', 'ai', 'ai'],
  ['artwork', 'Artwork', 'artwork', 'artwork'],
  ['reference', 'References', 'references', 'references'],
  ['video', 'Videos', 'videos', 'videos', false, true],
  ['scene', 'Scenes', 'scenes', 'scenes', false, true],
  ['aiVideo', 'AI', 'ai', 'ai', false, true],
  ['sexVideo', 'Sex', 'sex', 'sex/videos', true, true],
  ['keepsakeVideo', 'Keepsakes', 'keepsakes', 'keepsakes', true, true]
].map(([id, title, tab, folder, personal = false, video = false]) => ({id, title, tab, folder, personal, video}));
const folders = Object.fromEntries(choices.map(d => [d.id, d.folder]));
function destinations(config, library) {
  if (!['personal', 'performers', 'celebrities'].includes(library)) return [];
  const tabs = config.adultProfileTabs?.[library] || config.profileTabs?.[library] || {};
  return choices.filter(d => (!d.personal || library === 'personal') &&
    (d.id !== 'scene' || library === 'performers') &&
    (Object.hasOwn(tabs, d.tab) ? Boolean(tabs[d.tab]) : !(d.id === 'video' && library === 'performers')))
    .map(({id,title,video}) => ({id,title,video}));
}
function saveSelection({service, profileDir, choice, destinationFolder, file, sourceName, fs, now,
                        imageLimit, videoLimit, imageExtensions, videoExtensions}) {
  const ext = path.extname(file.originalName || '').toLowerCase();
  const allowed = choice.video ? videoExtensions.has(ext) :
    imageExtensions.has(ext) || ['.heic','.heif','.avif'].includes(ext);
  if (!allowed ||
      !file.buffer.length || file.buffer.length > (choice.video ? videoLimit : imageLimit)) {
    throw Error('Unsupported file format or size for this destination.');
  }
  if (choice.video && destinationFolder) throw Error('Choose a video library without a photo folder.');
  const dir = service.directory(profileDir, choice.id, destinationFolder, !destinationFolder);
  if (!dir) throw Error('Selected folder no longer exists.');
  const id = crypto.randomUUID();
  const destination = path.join(dir, Date.now() + '-' + id + ext);
  fs.writeFileSync(destination, file.buffer, {flag:'wx'});
  return {id, type:choice.id, mediaType:choice.video ? 'video' : 'image', destinationType:folders[choice.id],
    sourceName, sourceUrl:'device-upload', originalName:file.originalName, contentType:file.contentType,
    size:file.buffer.length, destination, relativeDestination:path.relative(profileDir,destination), savedAt:now};
}
module.exports = {destinations, folders, saveSelection};
