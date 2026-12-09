const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { ENCODER_DEFINITIONS } = require('./presets');

/**
 * Najde cestu k ffmpeg.exe v systému.
 */
function findFfmpegPath() {
  const candidates = [
    'ffmpeg',
    path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft',
      'WinGet',
      'Packages',
      'Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'ffmpeg-9.1-full_build',
      'bin',
      'ffmpeg.exe'
    ),
  ];

  for (const c of candidates) {
    if (c === 'ffmpeg') continue;
    if (fs.existsSync(c)) return c;
  }
  return 'ffmpeg';
}

/**
 * Spustí příkaz asynchronně a vrátí { code, stdout, stderr }.
 */
function runExec(cmd, args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      resolve({
        code: error ? error.code || 1 : 0,
        stdout: stdout || '',
        stderr: stderr || '',
      });
    });
  });
}

/**
 * Zjistí GPU adaptéry v systému Windows.
 */
async function detectGpus() {
  const psScript = `
    Get-CimInstance Win32_VideoController | ForEach-Object {
      [PSCustomObject]@{
        name = $_.Name
        ramMB = if ($_.AdapterRAM) { [math]::Round($_.AdapterRAM / 1MB) } else { 0 }
        driver = $_.DriverVersion
      }
    } | ConvertTo-Json -Compress
  `;
  const res = await runExec('powershell.exe', ['-NoProfile', '-Command', psScript], 5000);
  try {
    const parsed = JSON.parse(res.stdout.trim() || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

/**
 * Otestuje jednotlivý FFmpeg enkodér krátkým 0.1s syntetickým průchodem.
 */
async function probeEncoder(ffmpegPath, encoderId) {
  const args = [
    '-hide_banner',
    '-loglevel', 'error',
    '-f', 'lavfi',
    '-i', 'testsrc=duration=0.1:size=1280x720:rate=30',
    '-c:v', encoderId,
    '-f', 'null',
    '-',
  ];
  const res = await runExec(ffmpegPath, args, 5000);
  return {
    id: encoderId,
    available: res.code === 0,
    error: res.code === 0 ? null : (res.stderr || '').trim().split('\n')[0] || 'Unavailable',
  };
}

/**
 * Otestuje všechny definované hardwarové i softwarové enkodéry paralelně.
 */
async function probeAllEncoders(ffmpegPath) {
  const results = await Promise.all(
    ENCODER_DEFINITIONS.map(async (def) => {
      const probe = await probeEncoder(ffmpegPath, def.id);
      return {
        ...def,
        available: probe.available,
        reason: probe.error,
      };
    })
  );

  // Vyber nejlepší doporučený enkodér
  const priority = ['h264_nvenc', 'h264_mf', 'h264_amf', 'h264_qsv', 'hevc_nvenc', 'hevc_mf', 'libx264'];
  let recommended = results.find((r) => r.id === 'libx264');
  for (const id of priority) {
    const match = results.find((r) => r.id === id && r.available);
    if (match) {
      recommended = match;
      break;
    }
  }

  return { encoders: results, recommended };
}

/**
 * Zjistí dostupná DirectShow audio zařízení (mikrofony / virtuální vstupy).
 */
async function listAudioDevices(ffmpegPath) {
  const res = await runExec(
    ffmpegPath,
    ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'],
    4000
  );
  const lines = (res.stderr + '\n' + res.stdout).split(/\r?\n/);
  const devices = [];
  for (const line of lines) {
    const match = line.match(/\]\s+"([^"]+)"\s+\(audio\)/i);
    if (match) {
      devices.push({
        id: match[1],
        name: match[1],
        type: 'dshow',
      });
    }
  }
  return devices;
}

/**
 * Zjistí běžící aplikace pro per-app audio izolaci (WASAPI / procesy s oknem nebo známé audio appky).
 */
async function listAudioProcesses() {
  const psScript = `
    $known = @('discord','spotify','chrome','msedge','firefox','obs64','vlc','cs2','valorant','eldenring','cyberpunk2077','rocketleague','minecraft','javaw','gta5','forzahorizon5','witcher3')
    Get-Process | Where-Object { $_.MainWindowTitle -ne '' -or ($known -contains $_.ProcessName.ToLower()) } |
      Select-Object -Unique ProcessName, Id, MainWindowTitle |
      Select-Object -First 30 |
      ConvertTo-Json -Compress
  `;
  const res = await runExec('powershell.exe', ['-NoProfile', '-Command', psScript], 5000);
  try {
    const parsed = JSON.parse(res.stdout.trim() || '[]');
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((p) => p && p.ProcessName)
      .map((p) => ({
        pid: p.Id,
        processName: `${p.ProcessName}.exe`,
        displayName: p.MainWindowTitle ? `${p.ProcessName} — ${p.MainWindowTitle}` : p.ProcessName,
      }));
  } catch {
    return [];
  }
}

/**
 * Zkontroluje podporu DXGI ddagrab v FFmpeg a najde platný output_idx (0, 1...).
 */
async function checkDdagrabSupport(ffmpegPath) {
  const res = await runExec(ffmpegPath, ['-hide_banner', '-filters'], 4000);
  return res.stdout.includes('ddagrab');
}

async function probeBestDdagrabIndex(ffmpegPath) {
  for (const idx of [0, 1]) {
    const res = await runExec(
      ffmpegPath,
      ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `ddagrab=output_idx=${idx}:framerate=30`, '-t', '0.1', '-f', 'null', '-'],
      3000
    );
    if (res.code === 0) return idx;
  }
  return -1;
}

/**
 * Kompletní hardwarová diagnostika pro Kadr.
 */
async function runHardwareDiagnostics() {
  const ffmpegPath = findFfmpegPath();
  const [gpus, encoderReport, audioDevices, audioProcesses, hasDdagrab, ddagrabOutputIdx] = await Promise.all([
    detectGpus(),
    probeAllEncoders(ffmpegPath),
    listAudioDevices(ffmpegPath),
    listAudioProcesses(),
    checkDdagrabSupport(ffmpegPath),
    probeBestDdagrabIndex(ffmpegPath),
  ]);

  return {
    ffmpegPath,
    gpus,
    encoders: encoderReport.encoders,
    recommendedEncoder: encoderReport.recommended,
    audioDevices,
    audioProcesses,
    hasDdagrab,
    ddagrabOutputIdx,
    timestamp: Date.now(),
  };
}

function getWasapiMeterPath() {
  const resPath = process.resourcesPath ? path.join(process.resourcesPath, 'wasapi-meter.exe') : '';
  if (resPath && fs.existsSync(resPath) && !resPath.includes('app.asar')) return resPath;
  const assetsPath = path.join(__dirname, '..', '..', 'assets', 'wasapi-meter.exe');
  if (fs.existsSync(assetsPath) && !assetsPath.includes('app.asar')) return assetsPath;
  const devPath = path.join(__dirname, 'wasapi-meter.exe');
  if (fs.existsSync(devPath) && !devPath.includes('app.asar')) return devPath;
  return null;
}

let wasapiDaemon = null;
let latestWasapiData = { masterPeak: 0, sessions: [] };

function ensureWasapiDaemon() {
  if (wasapiDaemon && !wasapiDaemon.killed) return;
  const exe = getWasapiMeterPath();
  if (!exe) return;
  try {
    wasapiDaemon = spawn(exe, ['daemon'], { windowsHide: true });
    let buf = '';
    wasapiDaemon.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          latestWasapiData = JSON.parse(line);
        } catch {}
      }
    });
    wasapiDaemon.on('error', () => {
      wasapiDaemon = null;
    });
    wasapiDaemon.on('close', () => {
      wasapiDaemon = null;
    });
  } catch {
    wasapiDaemon = null;
  }
}

async function getWasapiMeters() {
  ensureWasapiDaemon();
  return latestWasapiData;
}

function stopWasapiDaemon() {
  if (wasapiDaemon && !wasapiDaemon.killed) {
    try { wasapiDaemon.kill(); } catch {}
    wasapiDaemon = null;
  }
}

async function setWasapiSessionVolume(pid, volume) {
  const exe = getWasapiMeterPath();
  if (!fs.existsSync(exe)) return false;
  await runExec(exe, ['setvol', String(pid), String(volume)], 1500);
  return true;
}

async function setWasapiSessionMute(pid, muted) {
  const exe = getWasapiMeterPath();
  if (!fs.existsSync(exe)) return false;
  await runExec(exe, ['mute', String(pid), muted ? '1' : '0'], 1500);
  return true;
}

module.exports = {
  findFfmpegPath,
  detectGpus,
  probeAllEncoders,
  listAudioDevices,
  listAudioProcesses,
  checkDdagrabSupport,
  runHardwareDiagnostics,
  getWasapiMeters,
  stopWasapiDaemon,
  setWasapiSessionVolume,
  setWasapiSessionMute,
};
