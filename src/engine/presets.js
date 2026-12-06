/**
 * Kadr — Rozlišení, FPS, Enkodéry a Dual-Canvas presety
 */

const CANVAS_PRESETS = [
  { id: '720p', label: '720p HD', width: 1280, height: 720, aspect: '16:9', tag: 'Low Load' },
  { id: '1080p', label: '1080p Full HD', width: 1920, height: 1080, aspect: '16:9', tag: 'Standard' },
  { id: '1440p', label: '1440p QHD', width: 2560, height: 1440, aspect: '16:9', tag: 'Sharp' },
  { id: '2160p', label: '4K UHD', width: 3840, height: 2160, aspect: '16:9', tag: 'Ultra' },
  { id: '2480p', label: '2480p Studio', width: 4408, height: 2480, aspect: '16:9', tag: 'Cinema' },
  { id: 'vertical_1080', label: '9:16 Vertical HD', width: 1080, height: 1920, aspect: '9:16', tag: 'TikTok / Reels' },
  { id: 'vertical_4k', label: '9:16 Vertical 4K', width: 2160, height: 3840, aspect: '9:16', tag: 'Shorts 4K' },
];

const FPS_OPTIONS = [24, 30, 60, 120, 144];

const ENCODER_DEFINITIONS = [
  {
    id: 'h264_nvenc',
    label: 'NVIDIA NVENC H.264',
    vendor: 'nvidia',
    codec: 'h264',
    hw: true,
    desc: 'Hardwarový čip NVIDIA (minimální dopad na FPS ve hře)',
  },
  {
    id: 'hevc_nvenc',
    label: 'NVIDIA NVENC HEVC (H.265)',
    vendor: 'nvidia',
    codec: 'hevc',
    hw: true,
    desc: 'Vyšší kvalita při nižším datovém toku',
  },
  {
    id: 'av1_nvenc',
    label: 'NVIDIA NVENC AV1',
    vendor: 'nvidia',
    codec: 'av1',
    hw: true,
    desc: 'Nejmodernější AV1 komprese (RTX 40+)',
  },
  {
    id: 'h264_mf',
    label: 'Windows HW H.264 (MediaFoundation)',
    vendor: 'windows',
    codec: 'h264',
    hw: true,
    desc: 'Hardwarový MFT enkodér přes ovladač GPU (kompatibilní s GTX 1060)',
  },
  {
    id: 'hevc_mf',
    label: 'Windows HW HEVC (MediaFoundation)',
    vendor: 'windows',
    codec: 'hevc',
    hw: true,
    desc: 'Hardwarový HEVC MFT enkodér přes ovladač GPU',
  },
  {
    id: 'h264_amf',
    label: 'AMD AMF H.264',
    vendor: 'amd',
    codec: 'h264',
    hw: true,
    desc: 'Hardwarový enkodér AMD Radeon',
  },
  {
    id: 'hevc_amf',
    label: 'AMD AMF HEVC',
    vendor: 'amd',
    codec: 'hevc',
    hw: true,
    desc: 'Hardwarový HEVC enkodér AMD Radeon',
  },
  {
    id: 'h264_qsv',
    label: 'Intel QuickSync H.264',
    vendor: 'intel',
    codec: 'h264',
    hw: true,
    desc: 'Hardwarový enkodér Intel QSV',
  },
  {
    id: 'libx264',
    label: 'CPU x264 (Ultrafast)',
    vendor: 'cpu',
    codec: 'h264',
    hw: false,
    desc: 'Softwarový záložní enkodér',
  },
];

const DEFAULT_AUDIO_TRACKS = [
  { id: 'master', trackIndex: 1, name: 'Master Mix', appFilter: null, volume: 1.0, muted: false, solo: false, color: '#22d3ee' },
  { id: 'game', trackIndex: 2, name: 'Hra (Izolovaná)', appFilter: 'game', volume: 0.95, muted: false, solo: false, color: '#10b981' },
  { id: 'mic', trackIndex: 3, name: 'Mikrofon', appFilter: 'mic', volume: 1.0, muted: false, solo: false, color: '#f59e0b' },
  { id: 'discord', trackIndex: 4, name: 'Discord', appFilter: 'discord.exe', volume: 0.85, muted: false, solo: false, color: '#818cf8' },
  { id: 'spotify', trackIndex: 5, name: 'Spotify', appFilter: 'spotify.exe', volume: 0.65, muted: false, solo: false, color: '#1db954' },
];

const DUAL_CANVAS_PRESETS = [
  { id: 'split_30_70', label: 'Kamera 30% / Hra 70%', camRatio: 0.30 },
  { id: 'split_35_65', label: 'Kamera 35% / Hra 65%', camRatio: 0.35 },
  { id: 'split_40_60', label: 'Kamera 40% / Hra 60%', camRatio: 0.40 },
  { id: 'split_50_50', label: 'Kamera 50% / Hra 50%', camRatio: 0.50 },
];

module.exports = {
  CANVAS_PRESETS,
  FPS_OPTIONS,
  ENCODER_DEFINITIONS,
  DEFAULT_AUDIO_TRACKS,
  DUAL_CANVAS_PRESETS,
};
