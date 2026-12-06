const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { CANVAS_PRESETS, FPS_OPTIONS } = require('../src/engine/presets');
const { runHardwareDiagnostics } = require('../src/engine/hardware-probe');
const { KadrRecorder, KadrStreamer, buildEncoderArgs } = require('../src/engine/recorder');

async function runTests() {
  console.log('1. Ověření presetů plátna a FPS...');
  const ids = CANVAS_PRESETS.map((p) => p.id);
  for (const req of ['720p', '1080p', '1440p', '2160p', '2480p', 'vertical_1080', 'vertical_4k']) {
    assert(ids.includes(req), `Chybí preset ${req}`);
  }
  assert.deepStrictEqual(FPS_OPTIONS, [24, 30, 60, 120, 144]);
  console.log('   OK: Všech 7 presetů plátna i 5 FPS voleb.');

  console.log('2. Spouštím hardwarovou diagnostiku (GPU, FFmpeg, enkodéry, ddagrab)...');
  const diag = await runHardwareDiagnostics();
  assert(diag.ffmpegPath, 'FFmpeg cesta nebyla nalezena');
  assert(diag.gpus.length > 0, 'Nebylo detekováno žádné GPU');
  assert(diag.recommendedEncoder && diag.recommendedEncoder.available, 'Chybí dostupný doporučený enkodér');
  assert(diag.hasDdagrab === true, 'Chybí podpora ddagrab (DXGI)');
  console.log(`   OK: GPU=${diag.gpus.map((g) => g.name).join(' + ')}, Enkodér=${diag.recommendedEncoder.id}`);

  console.log('3. Testuji Dual-Canvas (16:9 + 9:16 současně) na hardwarovém enkodéru...');
  const tmpOut = path.join(os.tmpdir(), 'kadr-test-out');
  if (fs.existsSync(tmpOut)) fs.rmSync(tmpOut, { recursive: true, force: true });

  // Vygenerujeme testovací JPEG snímek přes FFmpeg pro pipe test
  const sampleJpg = path.join(os.tmpdir(), 'kadr-sample.jpg');
  execFileSync(diag.ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=duration=0.1:size=1280x720:rate=1',
    '-frames:v', '1', sampleJpg,
  ]);
  const jpgBuf = fs.readFileSync(sampleJpg);

  const rec = new KadrRecorder(diag.ffmpegPath);
  rec.start({
    mode: 'composited',
    width: 1280,
    height: 720,
    fps: 30,
    encoderId: diag.recommendedEncoder.id,
    bitrateKbps: 6000,
    container: 'mkv',
    outputDir: tmpOut,
    dualCanvas: true,
    dualWidth: 720,
    dualHeight: 1280,
  });

  const pcmChunk = Buffer.alloc(4096, 12);
  for (let i = 0; i < 20; i++) {
    rec.writeFrame('main', jpgBuf);
    rec.writeFrame('dual', jpgBuf);
    rec.writeAudioChunk('desktop', pcmChunk);
    rec.writeAudioChunk('mic', pcmChunk);
    await new Promise((r) => setTimeout(r, 30));
  }

  rec.pause();
  assert.strictEqual(rec.state, 'paused');
  rec.resume();
  assert.strictEqual(rec.state, 'recording');

  rec.replayEnabled = true;
  rec.pushReplayFrame(jpgBuf);
  assert(rec.replayRing.length > 0, 'Replay buffer musí obsahovat snímky');

  const stopped = await rec.stop();
  assert(stopped.outputFiles.length === 4, `Očekávány 4 soubory (2x video + desktop wav + mic wav), bylo: ${stopped.outputFiles.length}`);
  assert(fs.existsSync(path.join(tmpOut, 'Video')), 'Chybí složka Video');
  assert(fs.existsSync(path.join(tmpOut, 'Audio from Desktop')), 'Chybí složka Audio from Desktop');
  assert(fs.existsSync(path.join(tmpOut, 'Audio from Mic')), 'Chybí složka Audio from Mic');
  for (const f of stopped.outputFiles) {
    assert(fs.existsSync(f), `Chybí soubor ${f}`);
    const stat = fs.statSync(f);
    assert(stat.size > 4000, `Soubor ${f} je příliš malý (${stat.size} B)`);
    console.log(`   OK: ${path.relative(tmpOut, f)} (${(stat.size / 1024).toFixed(1)} KB)`);
  }

  const streamer = new KadrStreamer(diag.ffmpegPath);
  assert.strictEqual(streamer.state, 'idle');
  assert(buildEncoderArgs('h264_mf', 6000, 60).includes('h264_mf'));
  console.log('   OK: KadrStreamer (RTMP) připraven.');

  fs.rmSync(tmpOut, { recursive: true, force: true });
  if (fs.existsSync(sampleJpg)) fs.unlinkSync(sampleJpg);
  console.log('✅ Všechny testy Kadr Engine & Dual-Canvas úspěšně prošly.');
}

runTests().catch((err) => {
  console.error('❌ Test selhal:', err);
  process.exit(1);
});
