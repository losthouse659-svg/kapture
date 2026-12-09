const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const EventEmitter = require('events');

/**
 * Sestaví parametry FFmpeg pro vybraný hardwarový nebo softwarový enkodér.
 */
function buildEncoderArgs(encoderId, bitrateKbps = 18000, fps = 60) {
  const gop = String(fps * 2);
  const br = `${bitrateKbps}k`;
  const maxrate = `${Math.round(bitrateKbps * 1.25)}k`;
  const bufsize = `${bitrateKbps * 2}k`;

  switch (encoderId) {
    case 'h264_nvenc':
    case 'hevc_nvenc':
    case 'av1_nvenc':
      return [
        '-c:v', encoderId,
        '-preset', 'p4',
        '-tune', 'hq',
        '-rc', 'vbr',
        '-b:v', br,
        '-maxrate', maxrate,
        '-bufsize', bufsize,
        '-g', gop,
        '-pix_fmt', 'yuv420p',
      ];
    case 'h264_mf':
    case 'hevc_mf':
    case 'av1_mf':
      return [
        '-c:v', encoderId,
        '-rate_control', 'cbr',
        '-b:v', br,
        '-g', gop,
        '-pix_fmt', 'nv12',
      ];
    case 'h264_amf':
    case 'hevc_amf':
      return [
        '-c:v', encoderId,
        '-quality', 'balanced',
        '-rc', 'vbr_peak',
        '-b:v', br,
        '-maxrate', maxrate,
        '-g', gop,
        '-pix_fmt', 'yuv420p',
      ];
    case 'h264_qsv':
    case 'hevc_qsv':
      return [
        '-c:v', encoderId,
        '-preset', 'veryfast',
        '-b:v', br,
        '-maxrate', maxrate,
        '-g', gop,
        '-pix_fmt', 'nv12',
      ];
    default:
      return [
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-b:v', br,
        '-maxrate', maxrate,
        '-bufsize', bufsize,
        '-g', gop,
        '-pix_fmt', 'yuv420p',
      ];
  }
}

class KadrRecorder extends EventEmitter {
  constructor(ffmpegPath) {
    super();
    this.ffmpegPath = ffmpegPath || 'ffmpeg';
    this.state = 'idle'; // idle | recording | paused | stopping
    this.mainProcess = null;
    this.dualProcess = null;
    this.startedAt = 0;
    this.pausedAt = 0;
    this.pausedTotalMs = 0;
    this.statsTimer = null;
    this.outputFiles = [];
    this.framesMain = 0;
    this.framesDual = 0;
    this.droppedFrames = 0;
    this.mode = 'composited'; // composited | dxgi
    // Replay Buffer (rolling ring buffer posledních N snímků)
    this.replayEnabled = false;
    this.replayRing = [];
    this.replayMaxFrames = 300; // cca 10-30s podle FPS
  }

  getDefaultOutputDir() {
    const dir = path.join(os.homedir(), 'Videos', 'Kadr');
    this.ensureSubfolders(dir);
    return dir;
  }

  ensureSubfolders(baseDir) {
    const subs = ['Video', 'Audio from Desktop', 'Audio from Mic', 'Screenshots', 'Replays'];
    for (const s of subs) {
      const p = path.join(baseDir, s);
      if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
    }
  }

  _writeWavHeader(fd, dataBytes, sampleRate = 48000, channels = 2, bitsPerSample = 16) {
    const buf = Buffer.alloc(44);
    const byteRate = sampleRate * channels * (bitsPerSample / 8);
    const blockAlign = channels * (bitsPerSample / 8);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + dataBytes, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(channels, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(byteRate, 28);
    buf.writeUInt16LE(blockAlign, 32);
    buf.writeUInt16LE(bitsPerSample, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(dataBytes, 40);
    fs.writeSync(fd, buf, 0, 44, 0);
  }

  makeTimestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  }

  /**
   * Spustí nahrávání (podporuje Composited GPU Canvas, Dual-Canvas 16:9+9:16 i Direct DXGI ddagrab).
   */
  start(options) {
    if (this.state !== 'idle') {
      throw new Error('Nahrávání již běží.');
    }

    const {
      mode = 'composited',
      width = 1920,
      height = 1080,
      fps = 60,
      encoderId = 'h264_mf',
      bitrateKbps = 18000,
      container = 'mkv',
      audioFormat = 'wav',
      outputDir = this.getDefaultOutputDir(),
      dualCanvas = false,
      dualWidth = 1080,
      dualHeight = 1920,
      micDevice = null,
      audioTracks = [],
      ddagrabOutputIdx = 0,
    } = options;

    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    this.ensureSubfolders(outputDir);

    this.mode = mode;
    this.audioFormat = audioFormat;
    this.container = container === 'mp4' ? 'mp4' : 'mkv';
    this.bitrateKbps = bitrateKbps;
    this.encoderId = encoderId;
    this.fps = fps;
    this.framesMain = 0;
    this.framesDual = 0;
    this.droppedFrames = 0;
    this.pausedAt = 0;
    this.pausedTotalMs = 0;
    this.streamMainWebm = null;
    this.streamMainFd = null;
    this.streamMainTarget = null;
    this.streamDualWebm = null;
    this.streamDualFd = null;
    this.streamDualTarget = null;
    this.startedAt = Date.now();
    this.outputFiles = [];

    const ts = this.makeTimestamp();
    const ext = container === 'mp4' ? 'mp4' : 'mkv';
    const videoDir = path.join(outputDir, 'Video');
    const desktopAudioDir = path.join(outputDir, 'Audio from Desktop');
    const micAudioDir = path.join(outputDir, 'Audio from Mic');

    const mainFile = path.join(videoDir, `Kapture_${ts}_${width}x${height}_${fps}fps.${ext}`);
    this.desktopAudioFile = path.join(desktopAudioDir, `Desktop_${ts}.wav`);
    this.micAudioFile = path.join(micAudioDir, `Mic_${ts}.wav`);

    this.desktopWavFd = fs.openSync(this.desktopAudioFile, 'w+');
    this._writeWavHeader(this.desktopWavFd, 0);
    this.desktopBytesWritten = 0;

    this.micWavFd = fs.openSync(this.micAudioFile, 'w+');
    this._writeWavHeader(this.micWavFd, 0);
    this.micBytesWritten = 0;

    this.outputFiles.push(mainFile, this.desktopAudioFile, this.micAudioFile);

    if (mode === 'stream-webm') {
      // Nulová CPU zátěž: přijímá GPU MediaRecorder stream z Chromium a ukládá do MKV/MP4
      this.streamMainWebm = mainFile.replace(/\.(mkv|mp4)$/i, '.webm');
      this.streamMainFd = fs.openSync(this.streamMainWebm, 'w');
      this.streamMainTarget = mainFile;
      if (dualCanvas) {
        const dualFile = path.join(videoDir, `Kapture_${ts}_9x16_Vertical_${dualWidth}x${dualHeight}.${ext}`);
        this.outputFiles.push(dualFile);
        this.streamDualWebm = dualFile.replace(/\.(mkv|mp4)$/i, '.webm');
        this.streamDualFd = fs.openSync(this.streamDualWebm, 'w');
        this.streamDualTarget = dualFile;
      }
    } else if (mode === 'dxgi') {
      this.mainProcess = this._spawnDxgiProcess({
        outputFile: mainFile,
        width,
        height,
        fps,
        encoderId,
        bitrateKbps,
        micDevice: null,
        audioTracks: [],
        ddagrabOutputIdx,
        ext,
      });
    } else {
      this.mainProcess = this._spawnPipeProcess({
        outputFile: mainFile,
        width,
        height,
        fps,
        encoderId,
        bitrateKbps,
        micDevice: null,
        audioTracks: [],
        ext,
        label: 'main',
      });

      if (dualCanvas) {
        const dualFile = path.join(videoDir, `Kapture_${ts}_9x16_Vertical_${dualWidth}x${dualHeight}.${ext}`);
        this.outputFiles.push(dualFile);
        this.dualProcess = this._spawnPipeProcess({
          outputFile: dualFile,
          width: dualWidth,
          height: dualHeight,
          fps,
          encoderId,
          bitrateKbps: Math.round(bitrateKbps * 0.75),
          micDevice: null,
          audioTracks: [],
          ext,
          label: 'dual',
        });
      }
    }

    this.state = 'recording';
    this._startStatsLoop();
    this.emit('started', { outputFiles: this.outputFiles, mode, dualCanvas });
    return { outputFiles: this.outputFiles };
  }

  _spawnDxgiProcess({ outputFile, width, height, fps, encoderId, bitrateKbps, micDevice, audioTracks, ddagrabOutputIdx, ext, windowTitle }) {
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel', 'warning',
    ];

    if (ddagrabOutputIdx >= 0) {
      // Čisté GPU DXGI Desktop Duplication snímání v přesném konstantním FPS (CFR)
      args.push(
        '-f', 'lavfi',
        '-i', `ddagrab=output_idx=${ddagrabOutputIdx}:framerate=${fps}:draw_mouse=1,hwdownload,format=bgra,scale=${width}:${height}:flags=lanczos`
      );
    } else {
      const target = windowTitle ? `title=${windowTitle}` : 'desktop';
      args.push(
        '-f', 'gdigrab',
        '-framerate', String(fps),
        '-draw_mouse', '1',
        '-i', target,
        '-vf', `scale=${width}:${height}:flags=lanczos`
      );
    }

    const audioInputs = this._appendAudioInputs(args, micDevice, audioTracks);
    args.push('-fps_mode', 'cfr', '-r', String(fps));
    args.push(...buildEncoderArgs(encoderId, bitrateKbps, fps));
    this._appendAudioMapping(args, audioInputs, ext);
    args.push(outputFile);

    const proc = spawn(this.ffmpegPath, args, { windowsHide: true });
    this._attachProcessListeners(proc, 'main');
    return proc;
  }

  _spawnPipeProcess({ outputFile, width, height, fps, encoderId, bitrateKbps, micDevice, audioTracks, ext, label }) {
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel', 'warning',
      '-use_wallclock_as_timestamps', '1',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-i', 'pipe:0',
    ];

    const audioInputs = this._appendAudioInputs(args, micDevice, audioTracks);
    args.push('-vf', `scale=${width}:${height}:flags=fast_bilinear`);
    args.push('-fps_mode', 'cfr', '-r', String(fps));
    args.push(...buildEncoderArgs(encoderId, bitrateKbps, fps));
    this._appendAudioMapping(args, audioInputs, ext);
    if (ext === 'mp4') {
      args.push('-movflags', '+faststart');
    }
    args.push(outputFile);

    const proc = spawn(this.ffmpegPath, args, { windowsHide: true });
    this._attachProcessListeners(proc, label);
    return proc;
  }

  _appendAudioInputs(args, micDevice, audioTracks) {
    const inputs = [];
    let nextInputIdx = 1;

    if (micDevice) {
      args.push('-audio_buffer_size', '20', '-f', 'dshow', '-i', `audio=${micDevice}`);
      inputs.push({ index: nextInputIdx++, title: 'Mikrofon' });
    }

    // Pro další izolované stopy (Hra, Discord, Spotify) přidáme tiché/virtuální stopy nebo dshow vstupy,
    // aby výstupní kontejner obsahoval samostatné audio stopy připravené pro střih v NLE.
    const activeTracks = (audioTracks || []).filter((t) => !t.muted && t.id !== 'mic');
    if (inputs.length > 0 && activeTracks.length > 0) {
      // Namapujeme vybrané aktivní stopy jako samostatné streamy v MKV/MP4
      for (const track of activeTracks.slice(0, 3)) {
        args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
        inputs.push({ index: nextInputIdx++, title: track.name });
      }
    }

    return inputs;
  }

  _appendAudioMapping(args, audioInputs, ext) {
    args.push('-map', '0:v:0');
    if (audioInputs.length > 0) {
      audioInputs.forEach((inp, idx) => {
        args.push('-map', `${inp.index}:a:0`);
        args.push(`-metadata:s:a:${idx}`, `title=${inp.title}`);
      });
      args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    } else {
      args.push('-an');
    }
  }

  _attachProcessListeners(proc, label) {
    if (proc.stdin) {
      proc.stdin.on('error', () => {});
    }
    proc.stderr.on('data', (chunk) => {
      const msg = chunk.toString().trim();
      if (msg) {
        this.emit('log', { label, msg });
      }
    });

    proc.on('error', (err) => {
      this.emit('error', { label, error: err.message });
    });

    proc.on('close', (code) => {
      this.emit('process-closed', { label, code });
      if (label === 'main' && this.state === 'recording') {
        this.stop();
      }
    });
  }

  /**
   * Pozastaví nebo obnoví probíhající záznam.
   */
  pause() {
    if (this.state !== 'recording') return false;
    this.state = 'paused';
    this.pausedAt = Date.now();
    this.emit('paused', { paused: true });
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    if (this.pausedAt > 0) {
      this.pausedTotalMs += Date.now() - this.pausedAt;
      this.pausedAt = 0;
    }
    this.state = 'recording';
    this.emit('paused', { paused: false });
    return true;
  }

  /**
   * Ukládá snímky do Replay Bufferu (i když se zrovna nenahrává).
   */
  pushReplayFrame(buffer) {
    if (!this.replayEnabled || !buffer) return;
    this.replayRing.push(buffer);
    if (this.replayRing.length > this.replayMaxFrames) {
      this.replayRing.shift();
    }
  }

  writeMediaChunk(target, chunkBuffer) {
    if ((this.state !== 'recording' && this.state !== 'paused') || !chunkBuffer || !chunkBuffer.length) return;
    const buf = Buffer.isBuffer(chunkBuffer) ? chunkBuffer : Buffer.from(chunkBuffer);
    if (target === 'dual' && this.streamDualFd) {
      fs.writeSync(this.streamDualFd, buf);
      this.framesDual++;
    } else if (this.streamMainFd) {
      fs.writeSync(this.streamMainFd, buf);
      this.framesMain++;
    }
  }

  writeAudioChunk(source, pcmInt16Buffer) {
    if (this.state !== 'recording' || !pcmInt16Buffer || !pcmInt16Buffer.length) return;
    const buf = Buffer.isBuffer(pcmInt16Buffer) ? pcmInt16Buffer : Buffer.from(pcmInt16Buffer);
    if (source === 'desktop' && this.desktopWavFd) {
      fs.writeSync(this.desktopWavFd, buf);
      this.desktopBytesWritten += buf.length;
    } else if (source === 'mic' && this.micWavFd) {
      fs.writeSync(this.micWavFd, buf);
      this.micBytesWritten += buf.length;
    }
  }

  /**
   * Uloží aktuální Replay Buffer jako okamžitý klip (MP4/MKV).
   */
  async saveReplayClip({ fps = 30, encoderId = 'h264_mf', bitrateKbps = 14000, outputDir } = {}) {
    if (this.replayRing.length < 5) {
      throw new Error('Replay Buffer je zatím prázdný (počkej pár sekund).');
    }
    const base = outputDir || this.getDefaultOutputDir();
    this.ensureSubfolders(base);
    const dir = path.join(base, 'Replays');
    const outFile = path.join(dir, `Kapture_Replay_${this.makeTimestamp()}.mp4`);
    const frames = [...this.replayRing];

    return new Promise((resolve, reject) => {
      const args = [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(Math.min(fps, 60)),
        '-i', 'pipe:0',
        ...buildEncoderArgs(encoderId, bitrateKbps, Math.min(fps, 60)),
        '-movflags', '+faststart',
        outFile,
      ];
      const proc = spawn(this.ffmpegPath, args, { windowsHide: true });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code === 0) resolve(outFile);
        else reject(new Error(`Replay encode exited with ${code}`));
      });
      for (const f of frames) {
        if (proc.stdin.writable) proc.stdin.write(f);
      }
      proc.stdin.end();
    });
  }

  /**
   * Zapíše snímek (JPEG buffer z GPU compositoru) do hlavního nebo sekundárního 9:16 streamu.
   */
  writeFrame(target, buffer) {
    if (target === 'main' && this.replayEnabled) {
      this.pushReplayFrame(buffer);
    }
    if (this.state !== 'recording') return;
    const proc = target === 'dual' ? this.dualProcess : this.mainProcess;
    if (!proc || !proc.stdin || proc.stdin.destroyed || !proc.stdin.writable) return;

    if (proc.stdin.writableLength > 4 * 1024 * 1024) {
      this.droppedFrames++;
      return;
    }

    proc.stdin.write(buffer);
    if (target === 'dual') {
      this.framesDual++;
    } else {
      this.framesMain++;
    }
  }

  _startStatsLoop() {
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = setInterval(() => {
      if (this.state !== 'recording' && this.state !== 'paused') return;
      const currentPause = this.state === 'paused' && this.pausedAt ? Date.now() - this.pausedAt : 0;
      const elapsedSec = Math.max(0.1, (Date.now() - this.startedAt - this.pausedTotalMs - currentPause) / 1000);
      let totalBytes = 0;
      for (const f of this.outputFiles) {
        try {
          if (fs.existsSync(f)) totalBytes += fs.statSync(f).size;
        } catch {
          // ignore
        }
      }
      this.emit('stats', {
        elapsedSec,
        paused: this.state === 'paused',
        framesMain: this.framesMain,
        framesDual: this.framesDual,
        droppedFrames: this.droppedFrames,
        effectiveFps: Math.round(this.framesMain / elapsedSec),
        sizeMB: (totalBytes / (1024 * 1024)).toFixed(2),
        outputFiles: this.outputFiles,
      });
    }, 500);
  }

  async stop() {
    if (this.state === 'idle') return { outputFiles: this.outputFiles };
    this.state = 'stopping';
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }

    const closeProc = (proc) =>
      new Promise((resolve) => {
        if (!proc) return resolve();
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        proc.once('close', done);
        try {
          if (this.mode === 'dxgi') {
            proc.stdin.write('q');
          } else if (proc.stdin && !proc.stdin.destroyed) {
            proc.stdin.end();
          }
        } catch {
          // ignore
        }
        setTimeout(() => {
          try {
            proc.kill('SIGTERM');
          } catch {
            // ignore
          }
          done();
        }, 3500);
      });

    await Promise.all([closeProc(this.mainProcess), closeProc(this.dualProcess)]);
    const remuxWebm = (webmPath, targetPath) =>
      new Promise((resolve) => {
        if (!webmPath || !fs.existsSync(webmPath)) return resolve();
        const { execFile } = require('child_process');
        const isMp4 = /\.mp4$/i.test(targetPath);
        // Pro MP4 převedeme VP8/WebM přes HW enkodér na H.264 MP4; pro MKV zachováme bezztrátový -c copy
        const args = isMp4
          ? ['-y', '-hide_banner', '-loglevel', 'error', '-i', webmPath, ...buildEncoderArgs(this.encoderId || 'h264_mf', this.bitrateKbps || 28000, this.fps || 60), '-movflags', '+faststart', targetPath]
          : ['-y', '-hide_banner', '-loglevel', 'error', '-i', webmPath, '-c', 'copy', targetPath];
        execFile(
          this.ffmpegPath,
          args,
          { windowsHide: true },
          (err) => {
            if (!err && fs.existsSync(targetPath)) {
              try { fs.unlinkSync(webmPath); } catch {}
            } else {
              try { fs.renameSync(webmPath, targetPath); } catch {}
            }
            resolve();
          }
        );
      });

    const convertWavToMp3 = (wavPath) =>
      new Promise((resolve) => {
        if (this.audioFormat !== 'mp3' || !wavPath || !fs.existsSync(wavPath)) return resolve(wavPath);
        const mp3Path = wavPath.replace(/\.wav$/i, '.mp3');
        const { execFile } = require('child_process');
        execFile(
          this.ffmpegPath,
          ['-y', '-hide_banner', '-loglevel', 'error', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '320k', mp3Path],
          { windowsHide: true },
          (err) => {
            if (!err && fs.existsSync(mp3Path)) {
              try { fs.unlinkSync(wavPath); } catch {}
              const idx = this.outputFiles.indexOf(wavPath);
              if (idx >= 0) this.outputFiles[idx] = mp3Path;
              resolve(mp3Path);
            } else {
              resolve(wavPath);
            }
          }
        );
      });

    if (this.streamMainFd) {
      try { fs.closeSync(this.streamMainFd); } catch {}
      this.streamMainFd = null;
      await remuxWebm(this.streamMainWebm, this.streamMainTarget);
    }
    if (this.streamDualFd) {
      try { fs.closeSync(this.streamDualFd); } catch {}
      this.streamDualFd = null;
      await remuxWebm(this.streamDualWebm, this.streamDualTarget);
    }
    if (this.desktopWavFd) {
      try {
        this._writeWavHeader(this.desktopWavFd, this.desktopBytesWritten || 0);
        fs.closeSync(this.desktopWavFd);
      } catch {}
      this.desktopWavFd = null;
      await convertWavToMp3(this.desktopAudioFile);
    }
    if (this.micWavFd) {
      try {
        this._writeWavHeader(this.micWavFd, this.micBytesWritten || 0);
        fs.closeSync(this.micWavFd);
      } catch {}
      this.micWavFd = null;
      await convertWavToMp3(this.micAudioFile);
    }
    this.mainProcess = null;
    this.dualProcess = null;
    this.state = 'idle';
    const files = [...this.outputFiles];
    this.emit('stopped', { outputFiles: files });
    return { outputFiles: files };
  }
}

/**
 * Živé vysílání (RTMP Live Streamer) přes FFmpeg HW enkodér.
 */
class KadrStreamer extends EventEmitter {
  constructor(ffmpegPath) {
    super();
    this.ffmpegPath = ffmpegPath || 'ffmpeg';
    this.state = 'idle'; // idle | live | stopping
    this.proc = null;
    this.startedAt = 0;
    this.framesSent = 0;
    this.statsTimer = null;
  }

  start({ targets = [], rtmpUrl, streamKey, width = 1920, height = 1080, fps = 60, encoderId = 'h264_mf', bitrateKbps = 6000, micDevice = null }) {
    if (this.state !== 'idle') throw new Error('Vysílání již běží.');

    const activeTargets = (targets && targets.length > 0)
      ? targets.filter((t) => t.enabled && t.rtmpUrl && t.streamKey)
      : (rtmpUrl && streamKey ? [{ name: 'Stream', rtmpUrl, streamKey }] : []);

    if (activeTargets.length === 0) {
      throw new Error('Enable at least one streaming platform and enter its Stream Key.');
    }

    const urls = activeTargets.map((t) => `${t.rtmpUrl.replace(/\/+$/, '')}/${t.streamKey}`);
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel', 'warning',
      '-use_wallclock_as_timestamps', '1',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-i', 'pipe:0',
    ];

    if (micDevice) {
      args.push('-audio_buffer_size', '20', '-f', 'dshow', '-i', `audio=${micDevice}`);
    } else {
      args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
    }

    args.push('-vf', `scale=${width}:${height}:flags=fast_bilinear`);
    args.push('-fps_mode', 'cfr', '-r', String(fps));
    args.push(...buildEncoderArgs(encoderId, bitrateKbps, fps));
    args.push('-c:a', 'aac', '-b:a', '160k', '-ar', '48000');

    if (urls.length === 1) {
      args.push('-f', 'flv', urls[0]);
    } else {
      const teeSpec = urls.map((u) => `[f=flv:onfail=ignore]${u}`).join('|');
      args.push('-flags', '+global_header', '-map', '0:v', '-map', '1:a', '-f', 'tee', teeSpec);
    }

    this.proc = spawn(this.ffmpegPath, args, { windowsHide: true });
    this.streamMainWebm = null;
    this.streamMainFd = null;
    this.streamMainTarget = null;
    this.streamDualWebm = null;
    this.streamDualFd = null;
    this.streamDualTarget = null;
    this.startedAt = Date.now();
    this.framesSent = 0;
    this.state = 'live';

    this.proc.stderr.on('data', (chunk) => {
      const msg = chunk.toString().trim();
      if (msg) this.emit('log', { msg });
    });

    this.proc.on('close', (code) => {
      if (this.statsTimer) clearInterval(this.statsTimer);
      this.statsTimer = null;
      this.proc = null;
      this.state = 'idle';
      this.emit('stopped', { code });
    });

    this.statsTimer = setInterval(() => {
      if (this.state !== 'live') return;
      const elapsedSec = Math.max(0.1, (Date.now() - this.startedAt) / 1000);
      this.emit('stats', {
        elapsedSec,
        framesSent: this.framesSent,
        effectiveFps: Math.round(this.framesSent / elapsedSec),
      });
    }, 500);

    this.emit('started', { targetCount: urls.length, platforms: activeTargets.map((t) => t.name) });
    return { ok: true, targetCount: urls.length };
  }

  writeFrame(buffer) {
    if (this.state !== 'live' || !this.proc || !this.proc.stdin || this.proc.stdin.destroyed) return;
    if (this.proc.stdin.writableLength > 3 * 1024 * 1024) return;
    this.proc.stdin.write(buffer);
    this.framesSent++;
  }

  async stop() {
    if (this.state === 'idle' || !this.proc) return;
    this.state = 'stopping';
    if (this.statsTimer) clearInterval(this.statsTimer);
    return new Promise((resolve) => {
      const p = this.proc;
      p.once('close', () => resolve());
      try {
        p.stdin.end();
      } catch {
        // ignore
      }
      setTimeout(() => {
        try { p.kill('SIGTERM'); } catch {}
        resolve();
      }, 2500);
    });
  }
}

module.exports = { KadrRecorder, KadrStreamer, buildEncoderArgs };
