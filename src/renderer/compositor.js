/**
 * Kadr — GPU Compositor & Dual-Canvas (16:9 + 9:16) Engine
 */

class KadrCompositor {
  constructor(mainCanvas, dualCanvas) {
    this.mainCanvas = mainCanvas;
    this.mainCtx = mainCanvas.getContext('2d', { alpha: false });
    this.dualCanvas = dualCanvas;
    this.dualCtx = dualCanvas.getContext('2d', { alpha: false });
    this.gpuProcessor = new window.GpuLayerProcessor();

    this.width = 1920;
    this.height = 1080;
    this.fps = 60;

    this.dualEnabled = false;
    this.dualWidth = 1080;
    this.dualHeight = 1920;
    this.dualCamRatio = 0.35;
    this.dualGamePanX = 0.5; // 0..1

    this.scenes = [
      { id: 'scene-game', name: 'Game + Facecam', layers: [] },
      { id: 'scene-desktop', name: 'Desktop Only', layers: [] },
      { id: 'scene-intro', name: 'Starting Soon', layers: [] },
      { id: 'scene-break', name: 'Be Right Back', layers: [] },
    ];
    this.activeSceneId = 'scene-game';
    this.selectedLayerId = null;

    // Media cache: layerId -> { video, stream, img, browserCanvas, ... }
    this.mediaMap = new Map();

    // Streaming pro FFmpeg
    this.isRecording = false;
    this.recordDual = false;
    this.onFrameCallback = null;
    this.lastFrameTime = 0;
    this.lastRecordPush = 0;
    this.rafId = null;

    // Offscreen export canvases (škálované na cílové rozlišení při zápisu do FFmpeg)
    this.exportMainCanvas = document.createElement('canvas');
    this.exportMainCtx = this.exportMainCanvas.getContext('2d', { alpha: false });
    this.exportDualCanvas = document.createElement('canvas');
    this.exportDualCtx = this.exportDualCanvas.getContext('2d', { alpha: false });

    this.showGuides = true;
    this.dragState = null;
  }

  getActiveScene() {
    return this.scenes.find((s) => s.id === this.activeSceneId) || this.scenes[0];
  }

  setResolution(width, height) {
    this.width = width;
    this.height = height;
    this.mainCanvas.width = width;
    this.mainCanvas.height = height;
  }

  setFps(fps) {
    this.fps = fps;
  }

  setDualConfig({ enabled, camRatio, gamePanX }) {
    if (typeof enabled === 'boolean') this.dualEnabled = enabled;
    if (typeof camRatio === 'number') this.dualCamRatio = camRatio;
    if (typeof gamePanX === 'number') this.dualGamePanX = gamePanX;
  }

  addScene(name) {
    const id = `scene-${Date.now()}`;
    this.scenes.push({ id, name: name || `Scéna ${this.scenes.length + 1}`, layers: [] });
    this.activeSceneId = id;
    this.selectedLayerId = null;
    return id;
  }

  deleteScene(id) {
    if (this.scenes.length <= 1) return false;
    this.scenes = this.scenes.filter((s) => s.id !== id);
    if (this.activeSceneId === id) {
      this.activeSceneId = this.scenes[0].id;
      this.selectedLayerId = null;
    }
    return true;
  }

  createLayerDefaults(type, name, extra = {}) {
    const id = `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const isCam = type === 'webcam';
    const isText = type === 'text';
    const isBrowser = type === 'browser';

    return {
      id,
      type,
      name: name || type,
      visible: true,
      locked: false,
      x: isCam ? Math.round(this.width * 0.72) : isText ? 60 : isBrowser ? 60 : 0,
      y: isCam ? Math.round(this.height * 0.66) : isText ? 60 : isBrowser ? Math.round(this.height * 0.75) : 0,
      width: isCam ? Math.round(this.width * 0.25) : isText ? 520 : isBrowser ? 460 : this.width,
      height: isCam ? Math.round(this.height * 0.28) : isText ? 110 : isBrowser ? 160 : this.height,
      opacity: 1.0,
      borderRadius: isCam ? 24 : 0,
      cropTop: 0,
      cropRight: 0,
      cropBottom: 0,
      cropLeft: 0,
      shadowBlur: isCam ? 28 : 0,
      shadowOffsetY: isCam ? 12 : 0,
      shadowColor: '#000000',
      chromaEnabled: false,
      chromaColor: '#00ff00',
      chromaSimilarity: 0.25,
      chromaSmoothness: 0.08,
      aiBgMode: 'none', // none | remove | blur
      aiSensitivity: 0.5,
      // Text specific
      text: isText ? 'KADR LIVE STUDIO' : '',
      fontSize: 48,
      fontColor: '#ffffff',
      fontWeight: '700',
      // Browser specific
      browserUrl: isBrowser ? 'https://kadr.local/chat-overlay' : '',
      browserTitle: isBrowser ? 'Chat / Alert Overlay' : '',
      ...extra,
    };
  }

  async attachDesktopSource(layerId, sourceId) {
    try {
      const targetW = Math.max(this.width, 1920);
      const targetH = Math.max(this.height, 1080);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: sourceId,
            minWidth: this.width,
            minHeight: this.height,
            maxWidth: Math.max(targetW, 3840),
            maxHeight: Math.max(targetH, 2160),
            maxFrameRate: this.fps,
          },
        },
      });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      this.mediaMap.set(layerId, { kind: 'video', video, stream });
      return true;
    } catch (err) {
      console.error('Desktop capture error:', err);
      return false;
    }
  }

  async attachWebcam(layerId, deviceId) {
    try {
      const constraints = {
        audio: false,
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      this.mediaMap.set(layerId, { kind: 'video', video, stream });
      return true;
    } catch (err) {
      console.error('Webcam error:', err);
      return false;
    }
  }

  attachImage(layerId, srcUrl) {
    const img = new Image();
    img.src = srcUrl;
    this.mediaMap.set(layerId, { kind: 'image', img });
  }

  removeLayer(layerId) {
    const scene = this.getActiveScene();
    scene.layers = scene.layers.filter((l) => l.id !== layerId);
    const media = this.mediaMap.get(layerId);
    if (media && media.stream) {
      media.stream.getTracks().forEach((t) => t.stop());
    }
    this.mediaMap.delete(layerId);
    if (this.selectedLayerId === layerId) {
      this.selectedLayerId = null;
    }
  }

  moveLayerOrder(layerId, delta) {
    const scene = this.getActiveScene();
    const idx = scene.layers.findIndex((l) => l.id === layerId);
    if (idx < 0) return;
    const target = idx + delta;
    if (target < 0 || target >= scene.layers.length) return;
    const [item] = scene.layers.splice(idx, 1);
    scene.layers.splice(target, 0, item);
  }

  startLoop() {
    if (this.rafId) return;
    let lastRender = performance.now();
    const tick = (now) => {
      // V klidu šetříme GPU/CPU na 30 FPS náhledu; při záznamu jedeme na plné cílové FPS
      const minStep = this.isRecording ? (1000 / Math.max(30, this.fps)) * 0.85 : 32;
      if (now - lastRender >= minStep) {
        lastRender = now;
        this.renderFrame(now);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);

    // Záložní časovač pouze při aktivním nahrávání na pozadí
    if (!this.bgTimer) {
      this.bgTimer = setInterval(() => {
        if (!this.isRecording) return;
        const now = performance.now();
        if (now - lastRender > (1000 / Math.max(30, this.fps)) * 1.8) {
          lastRender = now;
          this.renderFrame(now);
        }
      }, 16);
    }
  }

  renderFrame(now) {
    const ctx = this.mainCtx;
    const W = this.width;
    const H = this.height;

    // Hluboké tmavé plátno
    ctx.fillStyle = '#07090e';
    ctx.fillRect(0, 0, W, H);

    // Jemná mřížka prázdného plátna
    const scene = this.getActiveScene();
    if (scene.layers.length === 0) {
      this._drawEmptyGrid(ctx, W, H);
    }

    // Vykreslení všech viditelných vrstev
    for (const layer of scene.layers) {
      if (!layer.visible) continue;
      this._drawLayer(ctx, layer);
    }

    // Výběrový rámeček a vodítka (pouze pro preview, ne při exportu pokud chceme čistý výstup)
    if (this.showGuides && this.selectedLayerId && !this.isRecording) {
      const sel = scene.layers.find((l) => l.id === this.selectedLayerId);
      if (sel) this._drawSelectionOverlay(ctx, sel);
    }

    // Dual-Canvas 9:16 live render
    if (this.dualEnabled) {
      this._renderDualCanvas(scene);
    }

    // Udržuje canvas.captureStream aktivní i při statickém obraze (zabraňuje zkracování videa)
    if (this.isRecording) {
      this._heartbeatTick = ((this._heartbeatTick || 0) + 1) & 1;
      ctx.fillStyle = this._heartbeatTick ? 'rgba(1,1,1,0.02)' : 'rgba(0,0,0,0.02)';
      ctx.fillRect(W - 1, H - 1, 1, 1);
    }

    // Odeslání snímku do FFmpeg při nahrávání (okamžitě od prvního snímku)
    if (this.isRecording && this.onFrameCallback) {
      const interval = 1000 / this.fps;
      if (this.lastRecordPush === 0 || now - this.lastRecordPush >= interval * 0.75) {
        this.lastRecordPush = now;
        this._pushRecordingFrames();
      }
    }
  }

  _drawEmptyGrid(ctx, W, H) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    const step = Math.round(W / 16);
    for (let x = step; x < W; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = step; y < H; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.font = `600 ${Math.round(W * 0.018)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('KADR GPU COMPOSITOR • PŘIDEJ VRSTVU PRO ZÁZNAM', W / 2, H / 2);
    ctx.restore();
  }

  _getDrawableSource(layer) {
    const media = this.mediaMap.get(layer.id);
    if (layer.type === 'capture' || layer.type === 'webcam') {
      if (media && media.video && media.video.readyState >= 2) {
        const vw = media.video.videoWidth || 1280;
        const vh = media.video.videoHeight || 720;
        const needsGpu = layer.chromaEnabled || (layer.aiBgMode && layer.aiBgMode !== 'none');
        const el = needsGpu ? this.gpuProcessor.process(media.video, vw, vh, layer) : media.video;
        return { el, sw: vw, sh: vh };
      }
      return null;
    }
    if (layer.type === 'image') {
      if (media && media.img && media.img.complete && media.img.naturalWidth > 0) {
        return { el: media.img, sw: media.img.naturalWidth, sh: media.img.naturalHeight };
      }
      return null;
    }
    return null;
  }

  _drawLayer(ctx, layer) {
    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1.0;

    // Stín
    if (layer.shadowBlur > 0) {
      ctx.shadowColor = layer.shadowColor || 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = layer.shadowBlur;
      ctx.shadowOffsetY = layer.shadowOffsetY || 0;
    }

    const r = Math.min(layer.borderRadius || 0, Math.min(layer.width, layer.height) / 2);
    if (r > 0) {
      this._roundRectPath(ctx, layer.x, layer.y, layer.width, layer.height, r);
      ctx.clip();
    }

    if (layer.type === 'text') {
      ctx.shadowBlur = layer.shadowBlur || 12;
      ctx.fillStyle = layer.fontColor || '#ffffff';
      ctx.font = `${layer.fontWeight || '700'} ${layer.fontSize || 48}px "Segoe UI", sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(layer.text || '', layer.x + 12, layer.y + 12, layer.width - 24);
      ctx.restore();
      return;
    }

    if (layer.type === 'browser') {
      // Moderní skleněný Browser Source Widget
      const grad = ctx.createLinearGradient(layer.x, layer.y, layer.x + layer.width, layer.y + layer.height);
      grad.addColorStop(0, 'rgba(16, 22, 34, 0.86)');
      grad.addColorStop(1, 'rgba(10, 14, 24, 0.78)');
      ctx.fillStyle = grad;
      ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(layer.x + 1, layer.y + 1, layer.width - 2, layer.height - 2);
      ctx.fillStyle = '#22d3ee';
      ctx.font = '600 18px "Segoe UI", sans-serif';
      ctx.fillText(`🌐 ${layer.browserTitle || 'Browser Source'}`, layer.x + 18, layer.y + 34);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '400 14px "Segoe UI", sans-serif';
      ctx.fillText(layer.browserUrl || '', layer.x + 18, layer.y + 62, layer.width - 36);
      ctx.restore();
      return;
    }

    const src = this._getDrawableSource(layer);
    if (src) {
      const cL = ((layer.cropLeft || 0) / 100) * src.sw;
      const cR = ((layer.cropRight || 0) / 100) * src.sw;
      const cT = ((layer.cropTop || 0) / 100) * src.sh;
      const cB = ((layer.cropBottom || 0) / 100) * src.sh;
      const sx = Math.max(0, cL);
      const sy = Math.max(0, cT);
      const sw = Math.max(10, src.sw - cL - cR);
      const sh = Math.max(10, src.sh - cT - cB);
      ctx.drawImage(src.el, sx, sy, sw, sh, layer.x, layer.y, layer.width, layer.height);
    } else {
      // Placeholder dokud není zdroj připojen
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.font = '600 22px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(layer.name, layer.x + layer.width / 2, layer.y + layer.height / 2);
    }

    ctx.restore();
  }

  _renderDualCanvas(scene) {
    const ctx = this.dualCtx;
    const W = this.dualCanvas.width;
    const H = this.dualCanvas.height;

    ctx.fillStyle = '#07090e';
    ctx.fillRect(0, 0, W, H);

    const camH = Math.round(H * this.dualCamRatio);
    const gameH = H - camH;

    const camLayer = scene.layers.find((l) => l.visible && l.type === 'webcam');
    const gameLayer = scene.layers.find((l) => l.visible && l.type === 'capture');

    // 1. Spodní sekce: Hra / Displej (chytrý 9:16 výřez)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, camH, W, gameH);
    ctx.clip();

    if (gameLayer) {
      const src = this._getDrawableSource(gameLayer);
      if (src) {
        const targetRatio = W / gameH;
        const srcRatio = src.sw / src.sh;
        let sx = 0, sy = 0, sw = src.sw, sh = src.sh;
        if (srcRatio > targetRatio) {
          sw = src.sh * targetRatio;
          sx = (src.sw - sw) * this.dualGamePanX;
        } else {
          sh = src.sw / targetRatio;
          sy = (src.sh - sh) * 0.5;
        }
        ctx.drawImage(src.el, sx, sy, sw, sh, 0, camH, W, gameH);
      }
    } else {
      ctx.fillStyle = '#0d111a';
      ctx.fillRect(0, camH, W, gameH);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.font = '600 26px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('HRA / OBRAZOVKA (9:16)', W / 2, camH + gameH / 2);
    }
    ctx.restore();

    // 2. Horní sekce: Webkamera (nebo stylový placeholder)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, camH);
    ctx.clip();

    if (camLayer) {
      const src = this._getDrawableSource(camLayer);
      if (src) {
        const targetRatio = W / camH;
        const srcRatio = src.sw / src.sh;
        let sx = 0, sy = 0, sw = src.sw, sh = src.sh;
        if (srcRatio > targetRatio) {
          sw = src.sh * targetRatio;
          sx = (src.sw - sw) * 0.5;
        } else {
          sh = src.sw / targetRatio;
          sy = (src.sh - sh) * 0.35;
        }
        ctx.drawImage(src.el, sx, sy, sw, sh, 0, 0, W, camH);
      }
    } else {
      const grad = ctx.createLinearGradient(0, 0, W, camH);
      grad.addColorStop(0, '#101626');
      grad.addColorStop(1, '#1a122e');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, camH);
      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.font = '600 26px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('WEBKAMERA (HORNÍ SLOT)', W / 2, camH / 2);
    }
    ctx.restore();

    // Dělící neonová linka mezi kamerou a hrou
    ctx.fillStyle = 'rgba(34, 211, 238, 0.55)';
    ctx.fillRect(0, camH - 2, W, 4);
  }

  _pushRecordingFrames() {
    const targetW = this.width;
    const targetH = this.height;
    if (this.exportMainCanvas.width !== targetW || this.exportMainCanvas.height !== targetH) {
      this.exportMainCanvas.width = targetW;
      this.exportMainCanvas.height = targetH;
    }
    this.exportMainCtx.drawImage(this.mainCanvas, 0, 0, targetW, targetH);

    // Rychlé synchronní kódování bez fronty async Blobů (nulová odezva)
    if (!this._encodingMain) {
      this._encodingMain = true;
      this.exportMainCanvas.toBlob(
        (blob) => {
          this._encodingMain = false;
          if (!blob || !this.isRecording) return;
          blob.arrayBuffer().then((buf) => {
            this.onFrameCallback('main', new Uint8Array(buf));
          });
        },
        'image/jpeg',
        0.86
      );
    }

    if (this.recordDual && !this._encodingDual) {
      this._encodingDual = true;
      const dW = this.dualWidth;
      const dH = this.dualHeight;
      if (this.exportDualCanvas.width !== dW || this.exportDualCanvas.height !== dH) {
        this.exportDualCanvas.width = dW;
        this.exportDualCanvas.height = dH;
      }
      this.exportDualCtx.drawImage(this.dualCanvas, 0, 0, dW, dH);
      this.exportDualCanvas.toBlob(
        (blob) => {
          this._encodingDual = false;
          if (!blob || !this.isRecording) return;
          blob.arrayBuffer().then((buf) => {
            this.onFrameCallback('dual', new Uint8Array(buf));
          });
        },
        'image/jpeg',
        0.86
      );
    }
  }

  _drawSelectionOverlay(ctx, layer) {
    ctx.save();
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = Math.max(2, this.width / 640);
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(layer.x, layer.y, layer.width, layer.height);
    ctx.setLineDash([]);

    const hs = Math.max(12, this.width / 110);
    ctx.fillStyle = '#22d3ee';
    const corners = [
      [layer.x, layer.y],
      [layer.x + layer.width, layer.y],
      [layer.x, layer.y + layer.height],
      [layer.x + layer.width, layer.y + layer.height],
    ];
    for (const [cx, cy] of corners) {
      ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
    }
    ctx.restore();
  }

  _roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}

window.KadrCompositor = KadrCompositor;
