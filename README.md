# Kapture (Kadr Studio)

A modern, ultra-clean **OBS-style Bento UI** screen recorder & live streamer for Windows — built for zero clutter, minimal FPS impact, and separate multi-track audio.

---

## ✨ Key Features
- **Resolutions & FPS**: `720p`, `1080p`, `1440p`, `4K UHD`, `2480p`, and native vertical `9:16` (`1080×1920` / `2160×3840`) at `24 / 30 / 60 / 120 / 144 FPS`.
- **Hardware Encoders**: NVIDIA NVENC (`H.264 / HEVC / AV1`), Windows MediaFoundation HW (`h264_mf` / `hevc_mf`), AMD AMF, Intel QSV, plus DXGI / WGC capture.
- **Dual-Canvas (16:9 + 9:16 Simultaneously)**: Record widescreen for YouTube while saving a ready-to-post 9:16 vertical cut for TikTok / Reels / Shorts at the same time.
- **Separate Audio & Video Folders**: Every recording automatically saves organized, separate files inside `Videos\Kadr\`:
  - `Video\` (`16:9` + `9:16` Vertical clips)
  - `Audio from Desktop\` (lossless `.wav` system/game audio)
  - `Audio from Mic\` (lossless `.wav` microphone audio)
  - `Replays\` & `Screenshots\`
- **App-Only Capture & GPU Effects**: Record a single app/game window, webcam with Chroma Key & local AI background removal, images, and text.
- **Pause/Resume (`F11`), Replay Buffer (`F12`), Screenshot (`F9`) & RTMP Live Streaming** (Twitch, YouTube Live, Kick).
- **3 Built-in Themes**: *Kapture Bento Dark*, *Kadr Aurora Glass*, *OLED Pure Black*.

---

## 📥 How to Download & Run (Tutorial)

### Step 1: Go to Releases
Click **[Releases](https://github.com/losthouse659-svg/kapture/releases/latest)** on the right side of this GitHub repository (or use the link in the video description).

### Step 2: Download `Kapture.exe`
- Download **`Kapture.exe`** (standalone portable Windows app — just double-click to run!)
- *Or* download **`Kapture-Windows-x64.zip`**, extract it, and run `Kapture.exe`.

### Step 3: Optional FFmpeg Setup
For hardware-accelerated recording, ensure FFmpeg is installed on Windows:
```powershell
winget install Gyan.FFmpeg
```

### Run from Source (Developers)
```bash
git clone https://github.com/losthouse659-svg/kapture.git
cd kapture
npm install
npm start
```

---

## ⌨️ Global Hotkeys (Work In-Game)
| Hotkey | Action |
| :--- | :--- |
| **`F9`** | Instant Screenshot (PNG) |
| **`F10`** | Start / Stop Recording |
| **`F11`** | Pause / Resume Recording |
| **`F12`** | Save Instant Replay Clip |
