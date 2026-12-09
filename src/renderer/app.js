/**
 * Kapture (Kadr Studio) — UI Kontroler pro OBS-style Bento UI
 */

const state = {
  presets: null,
  diagnostics: null,
  selectedPresetId: '1080p',
  fps: 60,
  encoderId: 'h264_mf',
  ddagrabOutputIdx: -1,
  bitrateKbps: 28000,
  container: 'mp4',
  audioFormat: 'wav',
  micDevice: '',
  outputDir: '',
  captureMode: 'composited',
  recording: false,
  paused: false,
  replayEnabled: false,
  streaming: false,
  virtualCam: false,
  studioMode: false,
  audioChannels: [
    { id: 'mic', name: 'Microphone', volume: 0.9, muted: false, level: 0, wave: null },
    { id: 'system', name: 'System Audio', volume: 0.78, muted: false, level: 0, wave: null },
    { id: 'game', name: 'Game (Auto WASAPI)', volume: 0.88, muted: false, level: 0, pid: null, appName: null },
  ],
  wasapiSessions: [],
  streamTargets: [
    { id: 'twitch', name: 'Twitch', rtmpUrl: 'rtmp://live.twitch.tv/app', streamKey: '', enabled: true },
    { id: 'youtube', name: 'YouTube Live', rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2', streamKey: '', enabled: false },
    { id: 'kick', name: 'Kick', rtmpUrl: 'rtmps://fa723fc1b171.global-contribute.live-video.net/app', streamKey: '', enabled: false },
    { id: 'custom', name: 'Custom RTMP', rtmpUrl: '', streamKey: '', enabled: false },
  ],
  chatChannel: '',
};

const mainCanvas = document.getElementById('mainCanvas');
const dualCanvas = document.getElementById('dualCanvas');
const compositor = new window.KadrCompositor(mainCanvas, dualCanvas);
compositor.setDualConfig({ enabled: false });

async function init() {
  state.presets = await window.kadrAPI.getPresets();
  state.outputDir = state.presets.defaultOutputDir;

  loadSavedProfile();
  populateResolutionSelects();
  renderScenes();
  renderSources();
  renderAudioMixer();
  renderLayerInspector();
  renderStreamTargets();
  bindEvents();
  compositor.startLoop();
  restoreMediaSources();

  try {
    state.diagnostics = await window.kadrAPI.runDiagnostics();
    applyDiagnostics(state.diagnostics);
  } catch {
    setFooter('Kapture připraven (základní režim).');
  }

  initRealAudioEngine();
}

function saveProfile() {
  try {
    const payload = {
      theme: document.documentElement.getAttribute('data-theme') || 'bento',
      selectedPresetId: state.selectedPresetId,
      fps: state.fps,
      bitrateKbps: state.bitrateKbps,
      container: state.container,
      audioFormat: state.audioFormat,
      captureMode: state.captureMode,
      dualEnabled: compositor.dualEnabled,
      dualCamRatio: compositor.dualCamRatio,
      dualGamePanX: compositor.dualGamePanX,
      activeSceneId: compositor.activeSceneId,
      scenes: compositor.scenes,
      audioChannels: state.audioChannels.map((c) => ({ id: c.id, volume: c.volume, muted: c.muted })),
      streamTargets: state.streamTargets,
      chatChannel: state.chatChannel,
    };
    localStorage.setItem('kapture_profile_v1', JSON.stringify(payload));
  } catch {
    // ignore
  }
}

function loadSavedProfile() {
  try {
    const raw = localStorage.getItem('kapture_profile_v1');
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.theme) document.documentElement.setAttribute('data-theme', data.theme);
    if (data.selectedPresetId) state.selectedPresetId = data.selectedPresetId;
    if (data.fps) {
      state.fps = data.fps;
      compositor.setFps(data.fps);
    }
    if (data.bitrateKbps) state.bitrateKbps = data.bitrateKbps;
    if (data.container) state.container = data.container;
    if (data.audioFormat) state.audioFormat = data.audioFormat;
    if (data.captureMode) state.captureMode = data.captureMode;
    if (typeof data.dualEnabled === 'boolean') {
      compositor.setDualConfig({
        enabled: data.dualEnabled,
        camRatio: data.dualCamRatio ?? 0.35,
        gamePanX: data.dualGamePanX ?? 0.5,
      });
    } else {
      compositor.setDualConfig({ enabled: false });
    }
    if (Array.isArray(data.scenes) && data.scenes.length > 0) {
      compositor.scenes = data.scenes;
      compositor.activeSceneId = data.activeSceneId || data.scenes[0].id;
    }
    if (Array.isArray(data.audioChannels)) {
      for (const saved of data.audioChannels) {
        const target = state.audioChannels.find((c) => c.id === saved.id);
        if (target) {
          target.volume = saved.volume ?? target.volume;
          target.muted = !!saved.muted;
        }
      }
    }
    if (Array.isArray(data.streamTargets) && data.streamTargets.length > 0) {
      state.streamTargets = data.streamTargets;
    }
    if (data.chatChannel) state.chatChannel = data.chatChannel;
    const p = state.presets.canvasPresets.find((x) => x.id === state.selectedPresetId);
    if (p) compositor.setResolution(p.width, p.height);
  } catch {
    // ignore
  }
}

async function restoreMediaSources() {
  try {
    const desktopSources = await window.kadrAPI.getCaptureSources();
    for (const scene of compositor.scenes) {
      for (const layer of scene.layers) {
        if (layer.type === 'capture') {
          const match = desktopSources.find((s) => s.id === layer.sourceId || s.name === layer.sourceName || `App: ${s.name}` === layer.name);
          if (match) await compositor.attachDesktopSource(layer.id, match.id);
        } else if (layer.type === 'webcam') {
          await compositor.attachWebcam(layer.id);
        } else if (layer.type === 'image' && layer.imageUrl) {
          compositor.attachImage(layer.id, layer.imageUrl);
        }
      }
    }
    updateWebcamMiniPreview();
  } catch {
    // ignore
  }
}

function setFooter(msg) {
  document.getElementById('footerStatus').textContent = msg;
}

function formatTime(sec) {
  const s = Math.floor(sec || 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

function applyDiagnostics(diag) {
  const gpuName = (diag.gpus && diag.gpus[0] && diag.gpus[0].name) || 'GPU';
  if (diag.recommendedEncoder) state.encoderId = diag.recommendedEncoder.id;
  state.ddagrabOutputIdx = typeof diag.ddagrabOutputIdx === 'number' ? diag.ddagrabOutputIdx : -1;

  const encSel = document.getElementById('encoderSelect');
  encSel.innerHTML = '';
  for (const enc of diag.encoders) {
    const opt = document.createElement('option');
    opt.value = enc.id;
    opt.textContent = `${enc.label} ${enc.available ? '✓' : '✕'}`;
    opt.disabled = !enc.available;
    if (enc.id === state.encoderId) opt.selected = true;
    encSel.appendChild(opt);
  }
  updateEncoderHint();

  const micSel = document.getElementById('micDeviceSelect');
  micSel.innerHTML = '<option value="">Žádný mikrofon</option>';
  for (const d of diag.audioDevices || []) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = d.name;
    micSel.appendChild(opt);
  }
  if (diag.audioDevices && diag.audioDevices.length > 0) {
    state.micDevice = diag.audioDevices[0].id;
    micSel.value = state.micDevice;
    state.audioChannels[0].name = `Mikrofon (${diag.audioDevices[0].name.slice(0, 22)})`;
    renderAudioMixer();
  }

  document.getElementById('outputDirInput').value = state.outputDir;
  setFooter(`Kapture připraven k nahrávání a vysílání • ${gpuName} (${state.encoderId})`);
}

function updateEncoderHint() {
  if (!state.diagnostics) return;
  const enc = state.diagnostics.encoders.find((e) => e.id === state.encoderId);
  document.getElementById('encoderHint').textContent = enc ? enc.desc : '';
}

function populateResolutionSelects() {
  const targets = [document.getElementById('canvasPresetSelect'), document.getElementById('quickCanvasSelect')];
  for (const sel of targets) {
    sel.innerHTML = '';
    for (const p of state.presets.canvasPresets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.label} (${p.width}×${p.height})`;
      if (p.id === state.selectedPresetId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  const fpsTargets = [document.getElementById('fpsSelect'), document.getElementById('quickFpsSelect')];
  for (const sel of fpsTargets) {
    sel.innerHTML = '';
    for (const f of state.presets.fpsOptions) {
      const opt = document.createElement('option');
      opt.value = f;
      opt.textContent = `${f} FPS`;
      if (f === state.fps) opt.selected = true;
      sel.appendChild(opt);
    }
  }
  updateSpecLabel();
}

function updateSpecLabel() {
  const p = state.presets.canvasPresets.find((x) => x.id === state.selectedPresetId);
  const label = p ? `${p.id.replace('vertical_', '9:16 ')} ${state.fps}fps` : `${state.fps}fps`;
  document.getElementById('outputSpecLabel').textContent = label;
}

// ── Scény & Zdroje (včetně duplikování, přejmenování a šablon) ────────────────
function renderScenes() {
  const list = document.getElementById('scenesList');
  list.innerHTML = '';
  for (const s of compositor.scenes) {
    const row = document.createElement('div');
    row.className = `dock-item ${s.id === compositor.activeSceneId ? 'active' : ''}`;
    row.innerHTML = `
      <span class="dock-item-name">${s.name}</span>
      <div class="hover-actions">
        <button class="mini-act-btn" data-act="dup" title="Duplicate Scene">⧉</button>
        <button class="mini-act-btn" data-act="ren" title="Rename Scene">✎</button>
        ${compositor.scenes.length > 1 ? '<button class="mini-act-btn" data-act="del" title="Delete">✕</button>' : ''}
      </div>
    `;
    row.onclick = (e) => {
      const act = e.target.dataset.act;
      if (act === 'del') {
        compositor.deleteScene(s.id);
      } else if (act === 'dup') {
        const copy = JSON.parse(JSON.stringify(s));
        copy.id = `scene-${Date.now()}`;
        copy.name = `${s.name} (Copy)`;
        compositor.scenes.push(copy);
        compositor.activeSceneId = copy.id;
      } else if (act === 'ren') {
        const nextName = prompt('Scene name:', s.name);
        if (nextName && nextName.trim()) s.name = nextName.trim();
      } else {
        compositor.activeSceneId = s.id;
        compositor.selectedLayerId = null;
      }
      renderScenes();
      renderSources();
      renderLayerInspector();
      saveProfile();
    };
    list.appendChild(row);
  }
}

let templateCursor = 0;
function insertSceneTemplate() {
  const templates = [
    () => {
      const id = compositor.addScene('🎮 Gaming + Facecam + Chat');
      const s = compositor.getActiveScene();
      s.layers.push(
        compositor.createLayerDefaults('webcam', 'Webcam', { x: 1410, y: 690, width: 450, height: 320, borderRadius: 24 }),
        compositor.createLayerDefaults('text', 'Stream Title', { x: 50, y: 40, width: 520, height: 80, text: 'LIVE • KAPTURE STUDIO', fontSize: 38, fontColor: '#E87A45' })
      );
      return id;
    },
    () => {
      const id = compositor.addScene('🎙 Just Chatting');
      const s = compositor.getActiveScene();
      s.layers.push(
        compositor.createLayerDefaults('webcam', 'Full Webcam', { x: 160, y: 90, width: 1600, height: 900, borderRadius: 28 }),
        compositor.createLayerDefaults('text', 'Chatting Banner', { x: 80, y: 960, width: 700, height: 80, text: 'JUST CHATTING • ASK ANYTHING', fontSize: 36, fontColor: '#ECEEF2' })
      );
      return id;
    },
    () => {
      const id = compositor.addScene('⏳ Starting Soon');
      const s = compositor.getActiveScene();
      s.layers.push(
        compositor.createLayerDefaults('text', 'Starting Soon Text', { x: 460, y: 460, width: 1000, height: 140, text: 'STREAM STARTING SOON...', fontSize: 64, fontColor: '#E87A45' })
      );
      return id;
    },
  ];
  templates[templateCursor % templates.length]();
  templateCursor++;
  renderScenes();
  renderSources();
  renderLayerInspector();
  restoreMediaSources();
  saveProfile();
}

function renderSources() {
  const list = document.getElementById('sourcesList');
  const scene = compositor.getActiveScene();
  list.innerHTML = '';

  const icons = { capture: '🖥', webcam: '📷', image: '🖼', text: '🔤', browser: '🌐' };
  const items = [...scene.layers].reverse();

  if (items.length === 0) {
    const placeholders = [
      { icon: '🎮', label: 'App / Game', type: 'capture' },
      { icon: '📷', label: 'Webcam', type: 'webcam' },
      { icon: '🎤', label: 'Microphone', type: 'audio' },
      { icon: '🔊', label: 'System Audio', type: 'audio' },
    ];
    for (const ph of placeholders) {
      const row = document.createElement('div');
      row.className = 'dock-item';
      row.innerHTML = `<div class="dock-item-left"><span>${ph.icon}</span><span class="dock-item-name">${ph.label}</span></div>`;
      row.onclick = () => {
        if (ph.type === 'capture') openAddSourceModal();
        else if (ph.type === 'webcam') addWebcamLayer();
        else switchTab('settings');
      };
      list.appendChild(row);
    }
    return;
  }

  for (const layer of items) {
    const row = document.createElement('div');
    row.className = `dock-item ${layer.id === compositor.selectedLayerId ? 'active' : ''}`;
    row.innerHTML = `
      <div class="dock-item-left">
        <span>${icons[layer.type] || '▪'}</span>
        <span class="dock-item-name">${layer.name}</span>
      </div>
      <div class="hover-actions">
        <button class="mini-act-btn" data-act="eye">${layer.visible ? '👁' : '🚫'}</button>
        <button class="mini-act-btn" data-act="del">✕</button>
      </div>
    `;
    row.onclick = (e) => {
      const act = e.target.dataset.act;
      if (act === 'eye') {
        layer.visible = !layer.visible;
        renderSources();
        return;
      }
      if (act === 'del') {
        compositor.removeLayer(layer.id);
        updateWebcamMiniPreview();
        renderSources();
        renderLayerInspector();
        return;
      }
      compositor.selectedLayerId = layer.id;
      renderSources();
      renderLayerInspector();
    };
    list.appendChild(row);
  }
  updateWebcamMiniPreview();
}

function updateWebcamMiniPreview() {
  const wrap = document.getElementById('webcamMiniPreviewWrap');
  const video = document.getElementById('webcamMiniVideo');
  const camLayer = compositor.getActiveScene().layers.find((l) => l.type === 'webcam' && l.visible);
  const media = camLayer ? compositor.mediaMap.get(camLayer.id) : null;
  if (media && media.stream) {
    if (video.srcObject !== media.stream) video.srcObject = media.stream;
    wrap.classList.remove('hidden');
  } else {
    wrap.classList.add('hidden');
  }
}

// ── Směšovač zvuku (Reálný Web Audio Mic + Desktop Loopback + Windows WASAPI) ──
let micAudioCtx = null;
let micAnalyser = null;
let micGainNode = null;
let micTimeData = null;
let desktopGainNode = null;
let wasapiPolling = false;
const peakHistory = { system: new Array(44).fill(0), game: new Array(44).fill(0) };

function float32StereoToInt16Bytes(left, right) {
  const len = left.length;
  const out = new Int16Array(len * 2);
  for (let i = 0; i < len; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    out[i * 2] = l < 0 ? l * 0x8000 : l * 0x7fff;
    out[i * 2 + 1] = r < 0 ? r * 0x8000 : r * 0x7fff;
  }
  return new Uint8Array(out.buffer);
}

async function initRealAudioEngine() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    micAudioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
    const src = micAudioCtx.createMediaStreamSource(stream);
    micGainNode = micAudioCtx.createGain();
    micGainNode.gain.value = state.audioChannels[0].muted ? 0 : state.audioChannels[0].volume;
    micAnalyser = micAudioCtx.createAnalyser();
    micAnalyser.fftSize = 256;
    micTimeData = new Uint8Array(micAnalyser.frequencyBinCount);
    src.connect(micGainNode);
    micGainNode.connect(micAnalyser);

    const micProc = micAudioCtx.createScriptProcessor(4096, 2, 2);
    micGainNode.connect(micProc);
    micProc.connect(micAudioCtx.destination);
    micProc.onaudioprocess = (e) => {
      if (!state.recording || state.paused) return;
      const L = e.inputBuffer.getChannelData(0);
      const R = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : L;
      window.kadrAPI.writeAudio('mic', float32StereoToInt16Bytes(L, R));
      for (let c = 0; c < e.outputBuffer.numberOfChannels; c++) {
        e.outputBuffer.getChannelData(c).fill(0);
      }
    };
  } catch {
    // Mikrofon nemusí být připojen nebo povolen
  }

  // Reálný Desktop Audio Loopback (Audio from Desktop)
  try {
    const deskStream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'desktop' } },
      video: { mandatory: { chromeMediaSource: 'desktop', maxWidth: 32, maxHeight: 32, maxFrameRate: 1 } },
    });
    deskStream.getVideoTracks().forEach((t) => t.stop());
    const deskCtx = micAudioCtx || new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
    const deskSrc = deskCtx.createMediaStreamSource(new MediaStream(deskStream.getAudioTracks()));
    desktopGainNode = deskCtx.createGain();
    desktopGainNode.gain.value = state.audioChannels[1].muted ? 0 : state.audioChannels[1].volume;
    deskSrc.connect(desktopGainNode);

    const deskProc = deskCtx.createScriptProcessor(4096, 2, 2);
    desktopGainNode.connect(deskProc);
    deskProc.connect(deskCtx.destination);
    deskProc.onaudioprocess = (e) => {
      if (!state.recording || state.paused) return;
      const L = e.inputBuffer.getChannelData(0);
      const R = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : L;
      window.kadrAPI.writeAudio('desktop', float32StereoToInt16Bytes(L, R));
      for (let c = 0; c < e.outputBuffer.numberOfChannels; c++) {
        e.outputBuffer.getChannelData(c).fill(0);
      }
    };
  } catch {
    // Desktop loopback fallback
  }

  // Úsporný 15fps render VU metrů (místo 144fps překreslování DOM/canvasu)
  setInterval(() => {
    const micCh = state.audioChannels[0];
    if (micAnalyser && micTimeData && !micCh.muted) {
      micAnalyser.getByteTimeDomainData(micTimeData);
      let sumSq = 0;
      for (let i = 0; i < micTimeData.length; i++) {
        const v = (micTimeData[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / micTimeData.length);
      micCh.level = Math.min(100, Math.round(rms * 280));
      micCh.wave = micTimeData;
    } else {
      micCh.level = 0;
      micCh.wave = null;
    }

    for (const ch of state.audioChannels) {
      const bar = document.getElementById(`vu-${ch.id}`);
      const wave = document.getElementById(`wave-${ch.id}`);
      const lvl = ch.muted ? 0 : ch.level;
      if (bar) bar.style.width = `${lvl}%`;

      if (wave) {
        const wctx = wave.getContext('2d');
        wctx.clearRect(0, 0, wave.width, wave.height);
        wctx.beginPath();
        wctx.strokeStyle = ch.muted || lvl === 0 ? 'rgba(138,141,150,0.35)' : '#3E8E63';
        wctx.lineWidth = 1.2;

        if (ch.id === 'mic' && ch.wave && !ch.muted) {
          const step = Math.max(1, Math.floor(ch.wave.length / 44));
          for (let i = 0; i < 44; i++) {
            const sample = (ch.wave[i * step] - 128) / 128;
            const x = (i / 43) * wave.width;
            const y = 7 + sample * 12;
            if (i === 0) wctx.moveTo(x, y);
            else wctx.lineTo(x, y);
          }
        } else {
          const hist = peakHistory[ch.id] || peakHistory.system;
          for (let i = 0; i < hist.length; i++) {
            const x = (i / (hist.length - 1)) * wave.width;
            const amp = ch.muted ? 0 : (hist[i] / 100) * 6 * (i % 2 === 0 ? 1 : -1);
            const y = 7 + amp;
            if (i === 0) wctx.moveTo(x, y);
            else wctx.lineTo(x, y);
          }
        }
        wctx.stroke();
      }
    }
  }, 66);

  setInterval(async () => {
    if (wasapiPolling) return;
    wasapiPolling = true;
    try {
      const data = await window.kadrAPI.getWasapiMeters();
      state.wasapiSessions = data.sessions || [];

      const sysCh = state.audioChannels[1];
      const sysLvl = sysCh.muted ? 0 : Math.min(100, Math.round((data.masterPeak || 0) * 100 * sysCh.volume));
      sysCh.level = sysLvl;
      peakHistory.system.push(sysLvl);
      if (peakHistory.system.length > 44) peakHistory.system.shift();

      const gameCh = state.audioChannels[2];
      // Najdeme buď ručně vybraný PID, nebo nejaktivnější neherní/herní proces (mimo System a Kapture)
      let target = state.wasapiSessions.find((s) => gameCh.pid && s.pid === gameCh.pid);
      if (!target) {
        const candidates = state.wasapiSessions.filter(
          (s) => s.pid > 0 && !/^(System|electron|Kapture|kadr)$/i.test(s.name)
        );
        candidates.sort((a, b) => b.peak - a.peak);
        target = candidates[0];
      }

      if (target) {
        if (gameCh.pid !== target.pid) {
          gameCh.pid = target.pid;
          gameCh.appName = target.name;
          const labelEl = document.getElementById('title-game');
          if (labelEl) labelEl.textContent = `Hra (${target.name})`;
        }
        const gLvl = gameCh.muted ? 0 : Math.min(100, Math.round((target.peak || 0) * 100));
        gameCh.level = gLvl;
        peakHistory.game.push(gLvl);
      } else {
        gameCh.level = 0;
        peakHistory.game.push(0);
      }
      if (peakHistory.game.length > 44) peakHistory.game.shift();
    } catch {
      // ignore
    } finally {
      wasapiPolling = false;
    }
  }, 200);
}

function renderAudioMixer() {
  const host = document.getElementById('audioMixerList');
  host.innerHTML = '';

  for (const ch of state.audioChannels) {
    const el = document.createElement('div');
    el.className = 'mixer-ch';
    const displayTitle = ch.id === 'game' && ch.appName ? `Hra (${ch.appName})` : ch.name;
    const speakerSvg = ch.muted
      ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#D9534F" stroke-width="2"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
      : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    el.innerHTML = `
      <div class="mixer-ch-title"><span id="title-${ch.id}">${displayTitle}</span></div>
      <div class="vu-meter-wrap">
        <canvas class="vu-wave-canvas" id="wave-${ch.id}" width="260" height="14"></canvas>
        <div class="vu-bar-track"><div class="vu-bar-fill" id="vu-${ch.id}"></div></div>
      </div>
      <div class="vol-row">
        <input type="range" class="vol-slider" min="0" max="1" step="0.02" value="${ch.volume}" data-ch="${ch.id}">
        <button class="mute-btn" data-mute="${ch.id}" title="${ch.muted ? 'Zapnout zvuk' : 'Ztlumit'}">${speakerSvg}</button>
      </div>
    `;
    el.querySelector('[data-ch]').oninput = (e) => {
      ch.volume = parseFloat(e.target.value);
      if (ch.id === 'mic' && micGainNode) {
        micGainNode.gain.value = ch.muted ? 0 : ch.volume;
      } else if (ch.id === 'system' && desktopGainNode) {
        desktopGainNode.gain.value = ch.muted ? 0 : ch.volume;
      } else if (ch.id === 'game' && ch.pid) {
        window.kadrAPI.setWasapiVolume(ch.pid, ch.volume);
      }
    };
    el.querySelector('[data-mute]').onclick = () => {
      ch.muted = !ch.muted;
      if (ch.id === 'mic' && micGainNode) {
        micGainNode.gain.value = ch.muted ? 0 : ch.volume;
      } else if (ch.id === 'system' && desktopGainNode) {
        desktopGainNode.gain.value = ch.muted ? 0 : ch.volume;
      } else if (ch.id === 'game' && ch.pid) {
        window.kadrAPI.setWasapiMute(ch.pid, ch.muted);
      }
      renderAudioMixer();
    };
    host.appendChild(el);
  }
}

// ── Inspektor GPU efektů vrstvy ──────────────────────────────────────────────
function renderLayerInspector() {
  const host = document.getElementById('layerInspectorHost');
  const layer = compositor.getActiveScene().layers.find((l) => l.id === compositor.selectedLayerId);
  if (!layer) {
    host.innerHTML = '<h4>Vlastnosti vrstvy</h4><p class="sub-desc">Vyber vrstvu v docku Zdroje nebo klikni v náhledu pro úpravu ořezu, zaoblení, stínů, Chroma Key či AI oddělení pozadí.</p>';
    return;
  }

  host.innerHTML = `
    <h4>${layer.name}</h4>
    <div class="prop-row"><span>Position (X / Y)</span>
      <div><input type="number" data-prop="x" value="${layer.x}" class="dark-input" style="width:68px">
      <input type="number" data-prop="y" value="${layer.y}" class="dark-input" style="width:68px"></div>
    </div>
    <div class="prop-row"><span>Size (W / H)</span>
      <div><input type="number" data-prop="width" min="40" value="${layer.width}" class="dark-input" style="width:68px">
      <input type="number" data-prop="height" min="40" value="${layer.height}" class="dark-input" style="width:68px"></div>
    </div>
    <div class="prop-row"><span>Opacity</span><input type="range" data-prop="opacity" min="0.1" max="1" step="0.05" value="${layer.opacity}"></div>
    <div class="prop-row"><span>Rounded Corners</span><input type="range" data-prop="borderRadius" min="0" max="120" step="2" value="${layer.borderRadius}"></div>
    <div class="prop-row"><span>Drop Shadow (Blur)</span><input type="range" data-prop="shadowBlur" min="0" max="60" step="2" value="${layer.shadowBlur}"></div>
    <div class="prop-row"><span>Crop (Top / Bottom %)</span>
      <div><input type="number" data-prop="cropTop" min="0" max="45" value="${layer.cropTop}" class="dark-input" style="width:56px">
      <input type="number" data-prop="cropBottom" min="0" max="45" value="${layer.cropBottom}" class="dark-input" style="width:56px"></div>
    </div>
    <div class="prop-row"><span>Crop (Left / Right %)</span>
      <div><input type="number" data-prop="cropLeft" min="0" max="45" value="${layer.cropLeft}" class="dark-input" style="width:56px">
      <input type="number" data-prop="cropRight" min="0" max="45" value="${layer.cropRight}" class="dark-input" style="width:56px"></div>
    </div>
    <div class="prop-row"><span>Chroma Key (Green Screen)</span><input type="checkbox" data-prop="chromaEnabled" ${layer.chromaEnabled ? 'checked' : ''}></div>
    <div class="prop-row"><span>Key Color / Tolerance</span>
      <div><input type="color" data-prop="chromaColor" value="${layer.chromaColor}">
      <input type="range" data-prop="chromaSimilarity" min="0.05" max="0.6" step="0.01" value="${layer.chromaSimilarity}" style="width:90px"></div>
    </div>
    <div class="prop-row"><span>AI Webcam Background</span>
      <select data-prop="aiBgMode" class="dark-select">
        <option value="none" ${layer.aiBgMode === 'none' ? 'selected' : ''}>Off</option>
        <option value="remove" ${layer.aiBgMode === 'remove' ? 'selected' : ''}>Remove Background</option>
        <option value="blur" ${layer.aiBgMode === 'blur' ? 'selected' : ''}>Blur Background</option>
      </select>
    </div>
    ${layer.type === 'text' ? `<div class="prop-row"><span>Text Content</span><input type="text" data-prop="text" value="${layer.text}" class="dark-input" style="width:160px"></div>` : ''}
  `;

  host.querySelectorAll('[data-prop]').forEach((el) => {
    const key = el.dataset.prop;
    const ev = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(ev, () => {
      if (el.type === 'checkbox') layer[key] = el.checked;
      else if (el.type === 'range' || el.type === 'number') layer[key] = parseFloat(el.value) || 0;
      else layer[key] = el.value;
    });
  });
}

// ── Záložky & Témata ─────────────────────────────────────────────────────────
function switchTab(tabId) {
  document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  for (const id of ['record', 'stream', 'library', 'scenes', 'settings', 'backups']) {
    document.getElementById(`view-${id}`).classList.toggle('hidden', id !== tabId);
  }
  if (tabId === 'library') refreshLibrary();
}

async function refreshLibrary() {
  const grid = document.getElementById('libraryList');
  const files = await window.kadrAPI.listRecordings(state.outputDir);
  grid.innerHTML = '';
  if (files.length === 0) {
    grid.innerHTML = '<p class="sub-desc">Zatím zde nejsou žádné nahrávky.</p>';
    return;
  }
  for (const f of files) {
    const item = document.createElement('div');
    item.className = 'lib-item';
    item.innerHTML = `
      <div class="lib-name">${f.name}</div>
      <div class="lib-meta">${f.sizeMB} MB</div>
      <div style="display:flex;gap:6px;">
        <button class="ctrl-btn btn-matte" data-play="1" style="flex:1;">▶ Play</button>
        <button class="ctrl-btn btn-rec" data-del="1" style="width:40px;" title="Delete file">🗑</button>
      </div>
    `;
    item.querySelector('[data-play]').onclick = () => window.kadrAPI.openFile(f.path);
    item.querySelector('[data-del]').onclick = async () => {
      await window.kadrAPI.deleteFile(f.path);
      refreshLibrary();
      setFooter(`Deleted: ${f.name}`);
    };
    grid.appendChild(item);
  }
}

// ── Zdroje & Modaly (Pouze aplikace vs Celý displej) ─────────────────────────
let cachedDesktopSources = [];

async function openAddSourceModal(filterType = 'window') {
  document.getElementById('addSourceModal').classList.remove('hidden');
  const grid = document.getElementById('desktopSourceGrid');
  grid.innerHTML = '<p class="sub-desc">Načítám okna a displeje...</p>';
  cachedDesktopSources = await window.kadrAPI.getCaptureSources();
  renderDesktopSourceGrid(filterType);
}

function renderDesktopSourceGrid(filterType) {
  const grid = document.getElementById('desktopSourceGrid');
  document.querySelectorAll('[data-add-type]').forEach((b) => {
    b.classList.toggle('active', b.dataset.addType === filterType);
  });

  const filtered = cachedDesktopSources.filter((s) => !filterType || s.type === filterType);
  grid.innerHTML = '';
  if (filtered.length === 0) {
    grid.innerHTML = '<p class="sub-desc">Žádné otevřené okno nenalezeno.</p>';
    return;
  }

  for (const src of filtered) {
    const card = document.createElement('div');
    card.className = 'source-thumb';
    const iconImg = src.appIcon ? `<img src="${src.appIcon}" style="width:16px;height:16px;border-radius:4px;object-fit:contain;background:transparent;">` : '';
    card.innerHTML = `
      <img src="${src.thumbnail}" />
      <div style="display:flex;align-items:center;gap:6px;">
        ${iconImg}
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${src.name}</span>
      </div>
    `;
    card.onclick = async () => {
      document.getElementById('addSourceModal').classList.add('hidden');
      const label = src.type === 'window' ? `App: ${src.name}` : src.name;
      const layer = compositor.createLayerDefaults('capture', label, { sourceId: src.id, sourceName: src.name });
      compositor.getActiveScene().layers.push(layer);
      compositor.selectedLayerId = layer.id;
      await compositor.attachDesktopSource(layer.id, src.id);
      renderSources();
      renderLayerInspector();
      saveProfile();
      setFooter(`Added source: ${label}`);
    };
    grid.appendChild(card);
  }
}

async function addWebcamLayer() {
  const layer = compositor.createLayerDefaults('webcam', 'Kamera');
  compositor.getActiveScene().layers.push(layer);
  compositor.selectedLayerId = layer.id;
  await compositor.attachWebcam(layer.id);
  renderSources();
  renderLayerInspector();
}

// ── HUD Animace pouze pro uživatele (mimo nahrávané video) ──────────────────
let hudTimer = null;
function triggerHudAnimation(text, variant = 'rec', withBrackets = false, withFlash = false) {
  const overlay = document.getElementById('previewHudOverlay');
  const pill = document.getElementById('hudToastPill');
  const flash = document.getElementById('hudShutterFlash');

  pill.className = `hud-toast-pill ${variant}`;
  pill.textContent = text;
  void pill.offsetWidth;
  pill.classList.add('show');

  if (withBrackets) {
    overlay.classList.remove('anim-start');
    void overlay.offsetWidth;
    overlay.classList.add('anim-start');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => overlay.classList.remove('anim-start'), 900);
  }

  if (withFlash) {
    flash.classList.remove('flash');
    void flash.offsetWidth;
    flash.classList.add('flash');
  }
}

// ── Nahrávání, Pauza, Replay Buffer, Screenshot & Vysílání ───────────────────
let mainMediaRec = null;
let dualMediaRec = null;

function pickBestMimeType() {
  // Preferujeme HW H.264 nebo rychlé VP8 v čistém WebM kontejneru
  const candidates = [
    'video/webm;codecs=h264',
    'video/webm;codecs=vp8',
    'video/webm;codecs=vp9',
    'video/webm',
  ];
  for (const m of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  }
  return 'video/webm';
}

function startCanvasMediaRecorder(canvas, target, fps, bitrateKbps) {
  const stream = canvas.captureStream(fps);
  const rec = new MediaRecorder(stream, {
    mimeType: pickBestMimeType(),
    videoBitsPerSecond: bitrateKbps * 1000,
  });
  // Přísně sekvenční fronta zápisu, aby se WebM/EBML bloky nikdy nepomíchaly
  let writeChain = Promise.resolve();
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      const blob = e.data;
      writeChain = writeChain.then(async () => {
        const buf = await blob.arrayBuffer();
        window.kadrAPI.writeMediaChunk(target, new Uint8Array(buf));
      }).catch(() => {});
    }
  };
  rec._flushQueue = () => writeChain;
  rec.start(250);
  return rec;
}

function syncFrameCallback() {
  // toBlob pipe používáme jen pro RTMP stream nebo Replay Buffer; hlavní záznam jede přes GPU MediaRecorder!
  if (state.streaming || state.replayEnabled || (state.recording && state.captureMode === 'dxgi')) {
    compositor.recordDual = false;
    compositor.onFrameCallback = (target, bytes) => window.kadrAPI.writeFrame(target, bytes);
    compositor.isRecording = true;
  } else {
    compositor.isRecording = state.recording;
    compositor.onFrameCallback = null;
  }
}

async function toggleRecording() {
  if (!state.recording) {
    state.recording = true;
    state.paused = false;
    const useGpuStream = state.captureMode === 'composited';
    const effectiveMode = useGpuStream ? 'stream-webm' : 'dxgi';
    const activeScene = compositor.getActiveScene();
    const captureLayer = activeScene.layers.find((l) => l.visible && l.type === 'capture');
    const windowTitle = captureLayer && captureLayer.sourceName && !/screen|display|obrazovka/i.test(captureLayer.sourceName)
      ? captureLayer.sourceName
      : null;

    document.getElementById('mainFrameWrap').classList.add('is-recording');
    document.getElementById('mainFrameWrap').classList.remove('is-paused');
    document.getElementById('recIndicator').classList.add('active-rec');
    document.getElementById('recIndicator').classList.remove('paused-rec');
    document.getElementById('btnRecord').classList.add('active');
    document.getElementById('btnRecordLabel').textContent = 'Stop Recording';
    document.getElementById('btnPauseRecord').classList.remove('hidden', 'is-paused');
    document.getElementById('btnPauseRecord').textContent = '⏸';
    triggerHudAnimation('● RECORDING', 'rec', true, false);
    const dualActive = compositor.dualEnabled && useGpuStream;
    setFooter(dualActive
      ? `Recording Dual-Canvas (16:9 + 9:16) @ ${state.fps} FPS (F10 Stop • F11 Pause)...`
      : `Recording 16:9 only @ ${state.fps} FPS (F10 Stop • F11 Pause)...`);

    const p = state.presets.canvasPresets.find((x) => x.id === state.selectedPresetId) || { width: 1920, height: 1080 };
    await window.kadrAPI.startRecording({
      mode: effectiveMode,
      width: p.width,
      height: p.height,
      fps: state.fps,
      encoderId: state.encoderId,
      bitrateKbps: state.bitrateKbps,
      container: state.container,
      audioFormat: state.audioFormat,
      outputDir: state.outputDir,
      dualCanvas: compositor.dualEnabled && useGpuStream,
      dualWidth: 1080,
      dualHeight: 1920,
      micDevice: state.micDevice || null,
      ddagrabOutputIdx: state.ddagrabOutputIdx,
      windowTitle,
    });

    if (useGpuStream) {
      mainMediaRec = startCanvasMediaRecorder(mainCanvas, 'main', state.fps, state.bitrateKbps);
      if (compositor.dualEnabled) {
        dualMediaRec = startCanvasMediaRecorder(dualCanvas, 'dual', state.fps, Math.round(state.bitrateKbps * 0.75));
      }
    }
    syncFrameCallback();
  } else {
    const stopRec = (mr) =>
      new Promise((resolve) => {
        if (!mr || mr.state === 'inactive') return resolve();
        mr.onstop = async () => {
          if (mr._flushQueue) await mr._flushQueue();
          resolve();
        };
        try { mr.stop(); } catch { resolve(); }
      });
    await Promise.all([stopRec(mainMediaRec), stopRec(dualMediaRec)]);
    mainMediaRec = null;
    dualMediaRec = null;
    await window.kadrAPI.stopRecording();
  }
}

async function togglePauseRecording() {
  if (!state.recording) return;
  const pauseBtn = document.getElementById('btnPauseRecord');
  const recInd = document.getElementById('recIndicator');
  const wrap = document.getElementById('mainFrameWrap');
  if (!state.paused) {
    if (mainMediaRec && mainMediaRec.state === 'recording') mainMediaRec.pause();
    if (dualMediaRec && dualMediaRec.state === 'recording') dualMediaRec.pause();
    await window.kadrAPI.pauseRecording();
    state.paused = true;
    pauseBtn.textContent = '▶';
    pauseBtn.classList.add('is-paused');
    recInd.classList.remove('active-rec');
    recInd.classList.add('paused-rec');
    wrap.classList.remove('is-recording');
    wrap.classList.add('is-paused');
    triggerHudAnimation('⏸ PAUZA', 'pause', false, false);
    setFooter('Záznam pozastaven (F11 pro pokračování).');
  } else {
    if (mainMediaRec && mainMediaRec.state === 'paused') mainMediaRec.resume();
    if (dualMediaRec && dualMediaRec.state === 'paused') dualMediaRec.resume();
    await window.kadrAPI.resumeRecording();
    state.paused = false;
    pauseBtn.textContent = '⏸';
    pauseBtn.classList.remove('is-paused');
    recInd.classList.add('active-rec');
    recInd.classList.remove('paused-rec');
    wrap.classList.add('is-recording');
    wrap.classList.remove('is-paused');
    triggerHudAnimation('▶ POKRAČUJI', 'rec', true, false);
    setFooter('Záznam pokračuje...');
  }
}

async function toggleReplayBuffer() {
  state.replayEnabled = !state.replayEnabled;
  await window.kadrAPI.toggleReplay(state.replayEnabled);
  syncFrameCallback();
  const btn = document.getElementById('btnReplay');
  btn.classList.toggle('active', state.replayEnabled);
  btn.textContent = state.replayEnabled ? '💾 Replay Aktivní (F12)' : '⏪ Replay Buffer (F12)';
  setFooter(state.replayEnabled ? 'Replay Buffer běží — stiskni F12 pro uložení posledních sekund.' : 'Replay Buffer vypnut.');
}

async function saveReplayHighlight() {
  if (!state.replayEnabled) {
    await toggleReplayBuffer();
    return;
  }
  try {
    setFooter('Ukládám Replay klip...');
    const outFile = await window.kadrAPI.saveReplay({
      fps: state.fps,
      encoderId: state.encoderId,
      bitrateKbps: state.bitrateKbps,
      outputDir: state.outputDir,
    });
    triggerHudAnimation('⏪ KLIP ULOŽEN', 'shot', true, false);
    setFooter(`Replay klip uložen: ${outFile}`);
  } catch (err) {
    setFooter(`Replay: ${err.message}`);
  }
}

function takeScreenshot() {
  triggerHudAnimation('📸 SCREENSHOT', 'shot', false, true);
  mainCanvas.toBlob(async (blob) => {
    if (!blob) return;
    const buf = await blob.arrayBuffer();
    const file = await window.kadrAPI.saveScreenshot({ data: new Uint8Array(buf), outputDir: state.outputDir });
    setFooter(`Screenshot uložen (F9): ${file}`);
  }, 'image/png');
}

// ── Multi-Platform Streaming & Live Stream Chat (Twitch IRC) ─────────────────
function renderStreamTargets() {
  const host = document.getElementById('streamTargetsList');
  if (!host) return;
  host.innerHTML = '';
  for (const t of state.streamTargets) {
    const card = document.createElement('div');
    card.className = `target-card ${t.enabled ? 'enabled' : ''}`;
    card.innerHTML = `
      <div class="target-head">
        <span>${t.name}</span>
        <input type="checkbox" data-enable="${t.id}" ${t.enabled ? 'checked' : ''}>
      </div>
      <input type="text" data-url="${t.id}" value="${t.rtmpUrl}" placeholder="rtmp://..." class="dark-input" ${t.id !== 'custom' ? 'readonly' : ''}>
      <input type="password" data-key="${t.id}" value="${t.streamKey}" placeholder="Stream Key" class="dark-input">
    `;
    card.querySelector('[data-enable]').onchange = (e) => {
      t.enabled = e.target.checked;
      card.classList.toggle('enabled', t.enabled);
      saveProfile();
    };
    card.querySelector('[data-url]').oninput = (e) => {
      t.rtmpUrl = e.target.value.trim();
      saveProfile();
    };
    card.querySelector('[data-key]').oninput = (e) => {
      t.streamKey = e.target.value.trim();
      saveProfile();
    };
    host.appendChild(card);
  }
  const chatIn = document.getElementById('streamChatChannel');
  if (chatIn && state.chatChannel) chatIn.value = state.chatChannel;
  const sideChatIn = document.getElementById('chatChannelInput');
  if (sideChatIn && state.chatChannel) sideChatIn.value = state.chatChannel;
}

let chatWs = null;
function appendChatLine(user, msg, color = '#E87A45', isSys = false) {
  const box = document.getElementById('chatMessages');
  if (!box) return;
  const row = document.createElement('div');
  row.className = isSys ? 'chat-sys' : 'chat-msg';
  if (isSys) {
    row.textContent = msg;
  } else {
    const uSpan = document.createElement('span');
    uSpan.className = 'chat-user';
    uSpan.style.color = color;
    uSpan.textContent = `${user}:`;
    const mSpan = document.createElement('span');
    mSpan.textContent = msg;
    row.append(uSpan, mSpan);
  }
  box.appendChild(row);
  while (box.children.length > 120) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

function connectTwitchChat(channel) {
  const clean = (channel || '').trim().replace(/^#/, '').toLowerCase();
  if (!clean) return;
  state.chatChannel = clean;
  saveProfile();
  if (chatWs) {
    try { chatWs.close(); } catch {}
    chatWs = null;
  }
  document.getElementById('chatMessages').innerHTML = '';
  appendChatLine('', `Connecting to #${clean}...`, '#8A8D96', true);

  const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
  chatWs = ws;
  const colors = ['#E87A45', '#4A90E2', '#3E8E63', '#D49A3A', '#A855F7'];
  ws.onopen = () => {
    ws.send('CAP REQ :twitch.tv/tags');
    ws.send('PASS SCHMOOPIIE');
    ws.send(`NICK justinfan${Math.floor(10000 + Math.random() * 80000)}`);
    ws.send(`JOIN #${clean}`);
    appendChatLine('', `Connected to #${clean} live chat!`, '#3E8E63', true);
  };
  ws.onmessage = (ev) => {
    for (const line of ev.data.split('\r\n')) {
      if (!line) continue;
      if (line.startsWith('PING')) {
        ws.send('PONG :tmi.twitch.tv');
        continue;
      }
      const match = line.match(/:([^!]+)![^ ]+ PRIVMSG #[^ ]+ :(.*)$/);
      if (match) {
        const user = match[1];
        const text = match[2];
        const col = colors[user.length % colors.length];
        appendChatLine(user, text, col, false);
      }
    }
  };
  ws.onerror = () => appendChatLine('', 'Chat connection error.', '#D9534F', true);
}

async function toggleStreaming() {
  if (!state.streaming) {
    const active = state.streamTargets.filter((t) => t.enabled && t.rtmpUrl && t.streamKey);
    if (active.length === 0) {
      switchTab('stream');
      setFooter('Enable at least one platform and enter its Stream Key.');
      return;
    }
    const p = state.presets.canvasPresets.find((x) => x.id === state.selectedPresetId) || { width: 1920, height: 1080 };
    await window.kadrAPI.startStream({
      targets: active,
      width: p.width,
      height: p.height,
      fps: state.fps,
      encoderId: state.encoderId,
      bitrateKbps: parseInt(document.getElementById('streamBitrateInput').value, 10) || 6000,
      micDevice: state.micDevice || null,
    });
    state.streaming = true;
    syncFrameCallback();
    document.getElementById('liveIndicator').classList.add('active-live');
    document.getElementById('btnStream').classList.add('active');
    document.getElementById('btnStream').textContent = 'Stop Streaming';
    document.getElementById('btnStreamFromTab').textContent = 'Stop Multi-Stream';
    const names = active.map((t) => t.name).join(' + ');
    setFooter(`LIVE on ${names}`);

    if (state.chatChannel) {
      document.getElementById('liveChatPanel').classList.remove('hidden');
      connectTwitchChat(state.chatChannel);
    }
  } else {
    await window.kadrAPI.stopStream();
  }
}

// ── Události ─────────────────────────────────────────────────────────────────
function bindEvents() {
  window.addEventListener('beforeunload', saveProfile);
  document.getElementById('winMin').onclick = () => window.kadrAPI.windowControl('minimize');
  document.getElementById('winMax').onclick = () => window.kadrAPI.windowControl('maximize');
  document.getElementById('winClose').onclick = () => window.kadrAPI.windowControl('close');
  document.getElementById('btnQuit').onclick = () => window.kadrAPI.quitApp();

  // Témata
  document.getElementById('brandSwitcherBtn').onclick = () => {
    document.getElementById('themeDropdown').classList.toggle('hidden');
  };
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.onclick = () => {
      document.documentElement.setAttribute('data-theme', btn.dataset.setTheme);
      document.querySelectorAll('[data-set-theme]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('themeDropdown').classList.add('hidden');
    };
  });

  // Záložky
  document.querySelectorAll('.nav-tab').forEach((b) => {
    b.onclick = () => switchTab(b.dataset.tab);
  });
  document.getElementById('btnTopSettings').onclick = () => switchTab('settings');
  document.getElementById('btnDockSettings').onclick = () => switchTab('settings');
  document.getElementById('btnHistory').onclick = () => switchTab('backups');
  document.getElementById('btnProfile').onclick = () => switchTab('settings');
  document.getElementById('btnToggleInspector').onclick = () => switchTab('scenes');

  // Dual-Canvas / Studio Mód — jednotná synchronizace všech přepínačů
  const setDualEnabled = (enabled) => {
    const next = !!enabled;
    compositor.setDualConfig({ enabled: next });
    state.studioMode = next;
    document.getElementById('dualFrame').classList.toggle('hidden', !next);
    document.getElementById('btnToggleDual').classList.toggle('active', next);
    const studioBtn = document.getElementById('btnStudioMode');
    studioBtn.classList.toggle('active', next);
    studioBtn.textContent = next ? 'Dual-Canvas 9:16: ON' : 'Dual-Canvas 9:16: OFF';
    document.getElementById('dualEnabledChk').checked = next;
    saveProfile();
  };
  setDualEnabled(compositor.dualEnabled);
  document.getElementById('btnToggleDual').onclick = () => setDualEnabled(!compositor.dualEnabled);
  document.getElementById('btnStudioMode').onclick = () => setDualEnabled(!compositor.dualEnabled);

  document.getElementById('btnScreenshot').onclick = takeScreenshot;
  document.getElementById('btnPauseRecord').onclick = togglePauseRecording;
  document.getElementById('btnReplay').onclick = toggleReplayBuffer;

  document.getElementById('btnFullscreen').onclick = () => {
    if (!document.fullscreenElement) mainCanvas.requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  };

  // Rychlá změna rozlišení
  document.getElementById('quickSpecBtn').onclick = () => document.getElementById('quickSpecModal').classList.remove('hidden');
  document.getElementById('closeQuickSpec').onclick = () => document.getElementById('quickSpecModal').classList.add('hidden');
  document.getElementById('applyQuickSpec').onclick = () => {
    state.selectedPresetId = document.getElementById('quickCanvasSelect').value;
    state.fps = parseInt(document.getElementById('quickFpsSelect').value, 10);
    const p = state.presets.canvasPresets.find((x) => x.id === state.selectedPresetId);
    if (p) {
      compositor.setResolution(p.width, p.height);
      const autoBr = p.height >= 2160 ? 65000 : p.height >= 1440 ? 45000 : p.height >= 1080 ? 28000 : 15000;
      state.bitrateKbps = autoBr;
      document.getElementById('bitrateInput').value = String(autoBr);
    }
    compositor.setFps(state.fps);
    document.getElementById('canvasPresetSelect').value = state.selectedPresetId;
    document.getElementById('fpsSelect').value = String(state.fps);
    updateSpecLabel();
    saveProfile();
    document.getElementById('quickSpecModal').classList.add('hidden');
  };

  // Nastavení
  document.getElementById('canvasPresetSelect').onchange = (e) => {
    state.selectedPresetId = e.target.value;
    const p = state.presets.canvasPresets.find((x) => x.id === state.selectedPresetId);
    if (p) {
      compositor.setResolution(p.width, p.height);
      const autoBr = p.height >= 2160 ? 65000 : p.height >= 1440 ? 45000 : p.height >= 1080 ? 28000 : 15000;
      state.bitrateKbps = autoBr;
      document.getElementById('bitrateInput').value = String(autoBr);
    }
    updateSpecLabel();
    saveProfile();
  };
  document.getElementById('fpsSelect').onchange = (e) => {
    state.fps = parseInt(e.target.value, 10);
    compositor.setFps(state.fps);
    updateSpecLabel();
    saveProfile();
  };
  document.getElementById('encoderSelect').onchange = (e) => { state.encoderId = e.target.value; updateEncoderHint(); };
  document.getElementById('captureModeSelect').onchange = (e) => { state.captureMode = e.target.value; };
  document.getElementById('bitrateInput').onchange = (e) => { state.bitrateKbps = parseInt(e.target.value, 10) || 18000; };
  document.getElementById('containerSelect').value = state.container;
  document.getElementById('containerSelect').onchange = (e) => { state.container = e.target.value; saveProfile(); };
  document.getElementById('audioFormatSelect').value = state.audioFormat;
  document.getElementById('audioFormatSelect').onchange = (e) => { state.audioFormat = e.target.value; saveProfile(); };
  document.getElementById('micDeviceSelect').onchange = (e) => { state.micDevice = e.target.value; };
  document.getElementById('btnPickFolder').onclick = async () => {
    const dir = await window.kadrAPI.pickFolder();
    if (dir) { state.outputDir = dir; document.getElementById('outputDirInput').value = dir; }
  };

  // Dual-Canvas posuvníky
  document.getElementById('dualEnabledChk').onchange = (e) => {
    setDualEnabled(e.target.checked);
  };
  document.getElementById('dualRatioSlider').oninput = (e) => compositor.setDualConfig({ camRatio: parseInt(e.target.value, 10) / 100 });
  document.getElementById('dualPanSlider').oninput = (e) => compositor.setDualConfig({ gamePanX: parseInt(e.target.value, 10) / 100 });

  // Scény a Zdroje
  document.getElementById('btnAddScene').onclick = () => {
    compositor.addScene(`Scene ${compositor.scenes.length + 1}`);
    renderScenes();
    renderSources();
    saveProfile();
  };
  document.getElementById('btnAddSourceMenu').onclick = () => openAddSourceModal('window');
  document.getElementById('closeAddSourceModal').onclick = () => document.getElementById('addSourceModal').classList.add('hidden');
  document.querySelectorAll('[data-add-type]').forEach((btn) => {
    btn.onclick = async () => {
      const t = btn.dataset.addType;
      if (t === 'window' || t === 'screen') {
        renderDesktopSourceGrid(t);
        return;
      }
      document.getElementById('addSourceModal').classList.add('hidden');
      if (t === 'webcam') await addWebcamLayer();
      else if (t === 'image') {
        const url = await window.kadrAPI.pickImage();
        if (!url) return;
        const l = compositor.createLayerDefaults('image', 'Obrázek', { width: 480, height: 270, x: 80, y: 80 });
        compositor.getActiveScene().layers.push(l);
        compositor.selectedLayerId = l.id;
        compositor.attachImage(l.id, url);
      } else if (t === 'text') {
        const l = compositor.createLayerDefaults('text', 'Text');
        compositor.getActiveScene().layers.push(l);
        compositor.selectedLayerId = l.id;
      }
      renderSources();
      renderLayerInspector();
    };
  });

  document.getElementById('btnSceneTemplate').onclick = insertSceneTemplate;
  document.getElementById('btnToggleChat').onclick = () => {
    document.getElementById('liveChatPanel').classList.toggle('hidden');
  };
  document.getElementById('btnCloseChat').onclick = () => {
    document.getElementById('liveChatPanel').classList.add('hidden');
  };
  document.getElementById('btnConnectChat').onclick = () => {
    connectTwitchChat(document.getElementById('chatChannelInput').value);
  };
  document.getElementById('streamChatChannel').oninput = (e) => {
    state.chatChannel = e.target.value.trim();
    document.getElementById('chatChannelInput').value = state.chatChannel;
    saveProfile();
  };

  // Knihovna & Zálohy
  document.getElementById('btnRefreshAudio').onclick = async () => {
    const data = await window.kadrAPI.getWasapiMeters();
    const sessions = (data.sessions || []).filter((s) => s.pid > 0);
    state.wasapiSessions = sessions;
    if (sessions.length > 0) {
      const gameCh = state.audioChannels[2];
      const idx = sessions.findIndex((s) => s.pid === gameCh.pid);
      const next = sessions[(idx + 1) % sessions.length];
      gameCh.pid = next.pid;
      gameCh.appName = next.name;
      gameCh.volume = next.volume ?? 1.0;
      gameCh.muted = !!next.muted;
      renderAudioMixer();
      setFooter(`WASAPI kanál Hra připojen k procesu: ${next.name} (PID ${next.pid})`);
    } else {
      setFooter('WASAPI: Žádná další aktivní audio aplikace nebyla nalezena.');
    }
  };
  document.getElementById('btnRefreshLibrary').onclick = refreshLibrary;
  document.getElementById('btnOpenOutputDir').onclick = () => window.kadrAPI.openFolder(state.outputDir);
  document.getElementById('btnExportBackup').onclick = () => {
    const blob = new Blob([JSON.stringify({ scenes: compositor.scenes }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kapture-backup.json';
    a.click();
  };
  document.getElementById('btnResetDefaults').onclick = () => {
    compositor.scenes = [
      { id: 'scene-game', name: 'Hra + Facecam', layers: [] },
      { id: 'scene-desktop', name: 'Pouze plocha', layers: [] },
      { id: 'scene-intro', name: 'Úvodní obrazovka', layers: [] },
      { id: 'scene-break', name: 'Přestávka', layers: [] },
    ];
    compositor.activeSceneId = 'scene-game';
    renderScenes();
    renderSources();
  };

  // Záznam & Stream
  document.getElementById('btnRecord').onclick = toggleRecording;
  document.getElementById('btnStream').onclick = toggleStreaming;
  document.getElementById('btnStreamFromTab').onclick = toggleStreaming;

  window.kadrAPI.onRecordingStats((st) => {
    document.getElementById('recTimer').textContent = formatTime(st.elapsedSec);
    document.getElementById('recActivityBar').style.width = `${Math.min(100, st.effectiveFps)}%`;
  });
  window.kadrAPI.onRecordingLog((entry) => {
    if (entry && entry.msg && /error|failed|invalid/i.test(entry.msg)) {
      setFooter(`FFmpeg (${entry.label}): ${entry.msg.split('\n')[0]}`);
    }
  });
  window.kadrAPI.onRecordingStopped((data) => {
    state.recording = false;
    state.paused = false;
    syncFrameCallback();
    document.getElementById('mainFrameWrap').classList.remove('is-recording', 'is-paused');
    document.getElementById('recIndicator').classList.remove('active-rec', 'paused-rec');
    document.getElementById('btnRecord').classList.remove('active');
    document.getElementById('btnRecordLabel').textContent = 'Spustit záznam';
    document.getElementById('btnPauseRecord').classList.add('hidden');
    document.getElementById('recTimer').textContent = '00:00:00';
    document.getElementById('recActivityBar').style.width = '0%';
    triggerHudAnimation('■ ZÁZNAM ULOŽEN', 'stop', true, false);
    setFooter(`Záznam uložen: ${data.outputFiles[0] || ''}`);
  });

  window.kadrAPI.onHotkey((action) => {
    if (action === 'screenshot') takeScreenshot();
    else if (action === 'toggle-record') toggleRecording();
    else if (action === 'toggle-pause') togglePauseRecording();
    else if (action === 'save-replay') saveReplayHighlight();
  });

  window.kadrAPI.onStreamStats((st) => {
    document.getElementById('liveTimer').textContent = formatTime(st.elapsedSec);
    document.getElementById('liveActivityBar').style.width = `${Math.min(100, st.effectiveFps)}%`;
  });
  window.kadrAPI.onStreamStopped(() => {
    state.streaming = false;
    syncFrameCallback();
    document.getElementById('liveIndicator').classList.remove('active-live');
    document.getElementById('btnStream').classList.remove('active');
    document.getElementById('btnStream').textContent = 'Spustit vysílání';
    document.getElementById('btnStreamFromTab').textContent = 'Spustit živé vysílání';
    document.getElementById('liveActivityBar').style.width = '0%';
    setFooter('Živé vysílání ukončeno.');
  });
}

init();
