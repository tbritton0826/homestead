const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs/promises');
const run = promisify(execFile);
const span = 6;
const input = ['-protocol_whitelist','file','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,asf,mpegts'];
const extensions = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|ts|m2ts)$/i;

function registerMobilePlayback(app, authorizeFile, resolveFile) {
  let running = 0;
  app.get(['/api/media/mobile/index.m3u8','/api/media/mobile/part.ts'], authorizeFile, async (req,res) => {
    res.set('Cache-Control','private, no-store');
    const name = req.query.path;
    if (typeof name !== 'string' || !extensions.test(name) || /[\r\n\0]/.test(name)) return res.sendStatus(400);
    if (running >= 3) return res.sendStatus(503);
    running++;
    const abort = new AbortController();
    res.once('close', () => abort.abort());
    try {
      const file = resolveFile(name);
      if (!file || !extensions.test(file) || !(await fs.stat(file)).isFile()) return res.sendStatus(404);
      const options = {windowsHide:true, signal:abort.signal, timeout:15000};
      if (req.path.endsWith('.m3u8')) {
        const {stdout} = await run('ffprobe',['-v','error',...input,'-show_entries','format=duration','-of','csv=p=0',file], options);
        const duration = Number(stdout.trim());
        if (!Number.isFinite(duration) || duration <= 0 || duration > 86400) return res.sendStatus(422);
        const lines = ['#EXTM3U','#EXT-X-VERSION:3','#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-TARGETDURATION:6','#EXT-X-MEDIA-SEQUENCE:0'];
        for (let start=0; start<duration; start+=span) {
          lines.push('#EXTINF:'+Math.min(span,duration-start).toFixed(3)+',',
            'part.ts?start='+start+'&path='+encodeURIComponent(name));
        }
        return res.type('application/vnd.apple.mpegurl').send([...lines,'#EXT-X-ENDLIST',''].join('\n'));
      }
      const start = Number(req.query.start);
      if (!Number.isInteger(start) || start < 0 || start >= 86400 || start % span) return res.sendStatus(400);
      // Independent seeks avoid encoding the rest of a movie after the viewer closes it.
      const {stdout} = await run('ffmpeg',['-nostdin','-v','error',...input,'-ss',String(start),'-threads','3','-i',file,
        '-t',String(span),'-map','0:v:0','-map','0:a:0?','-sn','-dn',
        '-vf',"scale='min(iw,1920)':'min(ih,1080)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p",
        '-c:v','libx264','-preset','veryfast','-threads','3','-bf','0','-crf','21','-maxrate','6500k','-bufsize','9000k',
        '-c:a','aac','-ac','2','-ar','48000','-b:a','160k','-output_ts_offset',String(start),
        '-muxdelay','0','-mpegts_flags','+initial_discontinuity','-f','mpegts','pipe:1'], {...options,encoding:'buffer',timeout:45000,maxBuffer:16*1024*1024});
      if (!stdout.length) return res.sendStatus(422);
      return res.type('video/mp2t').send(stdout);
    } catch (error) {
      if (!res.destroyed) res.sendStatus(error.code === 'ENOENT' ? 503 : 422);
    } finally { running--; }
  });
}
module.exports = {registerMobilePlayback};
