const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, shell, globalShortcut } = require('electron');
const path = require('path');
const {
  runHardwareDiagnostics,
  listAudioProcesses,
  findFfmpegPath,
  getWasapiMeters,
  stopWasapiDaemon,
  setWasapiSessionVolume,
  setWasapiSessionMute,
} = require('../engine/hardware-probe');
const { KadrRecorder, KadrStreamer } = require('../engine/recorder');
const fs = require('fs');
const {
  CANVAS_PRESETS,
  FPS_OPTIONS,
  DEFAULT_AUDIO_TRACKS,
  DUAL_CANVAS_PRESETS,
} = require('../engine/presets');

// Zabrání Chromiu zpomalovat snímkování a časovače při minimalizaci nebo spuštěné hře na celou obrazovku
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// Single-Instance Lock: zabrání spuštění aplikace 2x najednou
if (!process.argv.includes('--capture-demo')) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    process.exit(0);
  }
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

let mainWindow = null;
let recorder = null;
let streamer = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#0E0F12',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    frame: false,
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  if (process.argv.includes('--capture-demo')) {
    require('../../promo/capture_demo.js');
    return;
  }
  const ffmpegPath = findFfmpegPath();
  recorder = new KadrRecorder(ffmpegPath);
  streamer = new KadrStreamer(ffmpegPath);

  recorder.on('stats', (stats) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kadr:recording-stats', stats);
    }
  });

  recorder.on('stopped', (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kadr:recording-stopped', data);
    }
  });

  recorder.on('log', (entry) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kadr:recording-log', entry);
    }
  });

  streamer.on('stats', (stats) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kadr:stream-stats', stats);
    }
  });

  streamer.on('stopped', (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kadr:stream-stopped', data);
    }
  });

  createWindow();

  // Globální klávesové zkratky (fungují i během hraní)
  const sendHotkey = (action) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kadr:hotkey', action);
    }
  };
  globalShortcut.register('F9', () => sendHotkey('screenshot'));
  globalShortcut.register('F10', () => sendHotkey('toggle-record'));
  globalShortcut.register('F11', () => sendHotkey('toggle-pause'));
  globalShortcut.register('F12', () => sendHotkey('save-replay'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', async () => {
  globalShortcut.unregisterAll();
  stopWasapiDaemon();
  if (recorder && recorder.state !== 'idle') {
    await recorder.stop();
  }
  if (streamer && streamer.state !== 'idle') {
    await streamer.stop();
  }
  if (process.platform !== 'darwin') app.quit();
});

// ── IPC Handlers ─────────────────────────────────────────────────────────────

ipcMain.handle('kadr:get-presets', () => ({
  canvasPresets: CANVAS_PRESETS,
  fpsOptions: FPS_OPTIONS,
  defaultAudioTracks: DEFAULT_AUDIO_TRACKS,
  dualCanvasPresets: DUAL_CANVAS_PRESETS,
  defaultOutputDir: recorder.getDefaultOutputDir(),
}));

ipcMain.handle('kadr:diagnostics', async () => {
  return await runHardwareDiagnostics();
});

ipcMain.handle('kadr:list-audio-processes', async () => {
  return await listAudioProcesses();
});

ipcMain.handle('kadr:wasapi-meters', async () => {
  return await getWasapiMeters();
});

ipcMain.handle('kadr:wasapi-set-volume', async (_evt, { pid, volume }) => {
  return await setWasapiSessionVolume(pid, volume);
});

ipcMain.handle('kadr:wasapi-set-mute', async (_evt, { pid, muted }) => {
  return await setWasapiSessionMute(pid, muted);
});

ipcMain.handle('kadr:get-capture-sources', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: true,
  });
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    type: s.id.startsWith('screen:') ? 'screen' : 'window',
    thumbnail: s.thumbnail.toDataURL(),
    appIcon: s.appIcon ? s.appIcon.toDataURL() : null,
  }));
});

ipcMain.handle('kadr:start-recording', async (_evt, options) => {
  return recorder.start(options);
});

ipcMain.handle('kadr:stop-recording', async () => {
  return await recorder.stop();
});

ipcMain.handle('kadr:pause-recording', () => recorder.pause());
ipcMain.handle('kadr:resume-recording', () => recorder.resume());

ipcMain.handle('kadr:toggle-replay', (_evt, enabled) => {
  recorder.replayEnabled = !!enabled;
  if (!recorder.replayEnabled) recorder.replayRing = [];
  return recorder.replayEnabled;
});

ipcMain.handle('kadr:save-replay', async (_evt, opts) => {
  return await recorder.saveReplayClip(opts);
});

ipcMain.handle('kadr:save-screenshot', async (_evt, { data, outputDir }) => {
  const dir = path.join(outputDir || recorder.getDefaultOutputDir(), 'Screenshots');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `Kapture_Shot_${recorder.makeTimestamp()}.png`);
  fs.writeFileSync(file, Buffer.from(data));
  return file;
});

ipcMain.on('kadr:write-frame', (_evt, { target, data }) => {
  if (data) {
    const buf = Buffer.from(data);
    if (recorder && (recorder.state === 'recording' || recorder.replayEnabled)) {
      recorder.writeFrame(target, buf);
    }
    if (streamer && streamer.state === 'live' && target === 'main') {
      streamer.writeFrame(buf);
    }
  }
});

ipcMain.on('kadr:write-audio', (_evt, { source, data }) => {
  if (recorder && recorder.state === 'recording' && data) {
    recorder.writeAudioChunk(source, Buffer.from(data));
  }
});

ipcMain.on('kadr:write-media-chunk', (_evt, { target, data }) => {
  if (recorder && data) {
    recorder.writeMediaChunk(target, Buffer.from(data));
  }
});

ipcMain.handle('kadr:start-stream', async (_evt, options) => {
  return streamer.start(options);
});

ipcMain.handle('kadr:stop-stream', async () => {
  return await streamer.stop();
});

ipcMain.handle('kadr:list-recordings', async (_evt, folderPath) => {
  const baseDir = folderPath || recorder.getDefaultOutputDir();
  if (!fs.existsSync(baseDir)) return [];
  const folders = ['', 'Video', 'Audio from Desktop', 'Audio from Mic', 'Replays', 'Screenshots'];
  const results = [];
  for (const sub of folders) {
    const dir = sub ? path.join(baseDir, sub) : baseDir;
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!/\.(mkv|mp4|wav|flv|mov|webm|png)$/i.test(f)) continue;
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      results.push({
        name: sub ? `${sub} / ${f}` : f,
        path: full,
        sizeMB: (st.size / (1024 * 1024)).toFixed(2),
        mtime: st.mtimeMs,
      });
    }
  }
  return results.sort((a, b) => b.mtime - a.mtime);
});

ipcMain.handle('kadr:open-file', async (_evt, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    await shell.openPath(filePath);
    return true;
  }
  return false;
});

ipcMain.handle('kadr:delete-file', async (_evt, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return true;
  }
  return false;
});

ipcMain.on('kadr:quit-app', () => {
  app.quit();
});

ipcMain.handle('kadr:pick-folder', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('kadr:pick-image', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Obrázky', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return `file://${res.filePaths[0].replace(/\\/g, '/')}`;
});

ipcMain.handle('kadr:open-folder', async (_evt, folderPath) => {
  const target = folderPath || recorder.getDefaultOutputDir();
  await shell.openPath(target);
  return true;
});

ipcMain.on('kadr:window-control', (_evt, action) => {
  if (!mainWindow) return;
  if (action === 'minimize') mainWindow.minimize();
  else if (action === 'maximize') {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  } else if (action === 'close') mainWindow.close();
});
