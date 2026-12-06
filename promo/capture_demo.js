/**
 * Zachytí reálné 1920x1080 záběry běžící aplikace Kapture pro promo Short.
 */
const { BrowserWindow, app } = require('electron');
const path = require('path');
const fs = require('fs');

const outDir = 'C:\\Users\\Lokas\\.gemini\\antigravity\\scratch\\kadr\\promo\\raw_frames';
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function captureClip(win, name, frames, intervalMs = 50) {
  const dir = path.join(outDir, name);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < frames; i++) {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `f_${String(i).padStart(4, '0')}.png`), img.toPNG());
    await sleep(intervalMs);
  }
}

(async () => {
  const win = new BrowserWindow({
    width: 1440,
    height: 860,
    backgroundColor: '#0E0F12',
    frame: false,
    show: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(900);

  // Scéna 1: Úvodní Bento UI + aktivní demo scéna na plátně
  await win.webContents.executeJavaScript(`
    (function(){
      const s = compositor.getActiveScene();
      const bg = compositor.createLayerDefaults('browser', 'Cyberpunk 2077 — Gameplay', {
        x: 0, y: 0, width: 1920, height: 1080, borderRadius: 0,
        browserTitle: 'KAPTURE 4K 144FPS • GAMEPLAY CAPTURE',
        browserUrl: 'NVIDIA NVENC / MediaFoundation HW • 0% FPS Drop'
      });
      const cam = compositor.createLayerDefaults('text', 'FACECAM AI CUTOUT', {
        x: 1380, y: 690, width: 480, height: 320, borderRadius: 24,
        text: 'LIVE CAM', fontSize: 42, fontColor: '#E87A45'
      });
      s.layers.push(bg, cam);
      renderSources();
    })();
  `);
  await captureClip(win, '01_bento_hero', 30, 50);

  // Scéna 2: Zapnutí Dual-Canvas (16:9 + 9:16 současně)
  await win.webContents.executeJavaScript(`document.getElementById('btnToggleDual').click();`);
  await captureClip(win, '02_dual_canvas', 36, 50);

  // Scéna 3: Animace spuštění záznamu (HUD overlay)
  await win.webContents.executeJavaScript(`
    document.getElementById('mainFrameWrap').classList.add('is-recording');
    document.getElementById('recIndicator').classList.add('active-rec');
    document.getElementById('btnRecord').classList.add('active');
    document.getElementById('btnRecordLabel').textContent = 'Zastavit záznam';
    document.getElementById('recTimer').textContent = '00:00:04';
    document.getElementById('recActivityBar').style.width = '78%';
    triggerHudAnimation('● ZÁZNAM SPUŠTĚN', 'rec', true, false);
  `);
  await captureClip(win, '03_rec_hud', 32, 45);

  // Scéna 4: Přepnutí na záložku Vysílat (RTMP) & Téma Aurora
  await win.webContents.executeJavaScript(`switchTab('stream');`);
  await captureClip(win, '04_live_stream', 24, 50);

  await win.webContents.executeJavaScript(`
    switchTab('record');
    document.documentElement.setAttribute('data-theme', 'aurora');
  `);
  await captureClip(win, '05_aurora_theme', 28, 50);

  // Scéna 6: Reálná stránka GitHub Release s Kapture.exe pro tutoriál stažení
  try {
    await win.loadURL('https://github.com/losthouse659-svg/kapture/releases/tag/v1.0.0');
    await sleep(1800);
    await win.webContents.executeJavaScript(`
      window.scrollTo({ top: 180, behavior: 'instant' });
      const links = Array.from(document.querySelectorAll('a'));
      const exeLink = links.find(a => /Kapture/i.test(a.textContent));
      if (exeLink) {
        exeLink.style.outline = '3px solid #E87A45';
        exeLink.style.borderRadius = '8px';
        exeLink.style.padding = '4px 10px';
        exeLink.style.background = 'rgba(232, 122, 69, 0.16)';
      }
    `);
    await captureClip(win, '06_github_download', 32, 50);
  } catch (e) {
    console.log('GitHub capture fallback:', e.message);
  }

  console.log('CAPTURE_DEMO_DONE');
  app.quit();
})();
