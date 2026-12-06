import os
import glob
import math
import json
import subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = r"C:\Users\Lokas\.gemini\antigravity\scratch\kadr"
PROMO_DIR = os.path.join(ROOT, "promo")
RAW_DIR = os.path.join(PROMO_DIR, "raw_frames")
VO_DIR = os.path.join(PROMO_DIR, "vo")
WORK_DIR = os.path.join(PROMO_DIR, "work")
OUT_VIDEO = os.path.join(PROMO_DIR, "Kapture_Promo_Short_9x16.mp4")

FFMPEG = r"C:\Users\Lokas\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin\ffmpeg.exe"
FFPROBE = FFMPEG.replace("ffmpeg.exe", "ffprobe.exe")
if not os.path.exists(FFMPEG):
    FFMPEG = "ffmpeg"
    FFPROBE = "ffprobe"

W, H = 1080, 1920
FPS = 60

os.makedirs(WORK_DIR, exist_ok=True)


def get_audio_duration(path):
    res = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path],
        capture_output=True, text=True
    )
    try:
        return float(res.stdout.strip())
    except Exception:
        return 2.8


def ease_out_cubic(t):
    t = max(0.0, min(1.0, t))
    return 1.0 - (1.0 - t) ** 3


def ease_in_out(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def load_font(size, bold=True):
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
    ]
    for c in candidates:
        if os.path.exists(c):
            return ImageFont.truetype(c, size)
    return ImageFont.load_default()


FONT_HOOK = load_font(76, True)
FONT_TITLE = load_font(64, True)
FONT_SUB = load_font(38, False)
FONT_TAG = load_font(28, True)


def make_backdrop():
    bg = Image.new("RGB", (W, H), (14, 15, 18))
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(glow)
    d.ellipse([-120, 180, 720, 980], fill=(232, 122, 69, 34))
    d.ellipse([360, 1020, 1220, 1820], fill=(74, 144, 226, 28))
    glow = glow.filter(ImageFilter.GaussianBlur(130))
    bg_rgba = bg.convert("RGBA")
    bg_rgba.alpha_composite(glow)
    return bg_rgba.convert("RGB")


BACKDROP = make_backdrop()


def draw_centered_text(draw, y, text, font, fill=(236, 238, 242), accent_words=None):
    accent_words = set(accent_words or [])
    words = text.split(" ")
    space_w = draw.textbbox((0, 0), " ", font=font)[2]
    word_boxes = [draw.textbbox((0, 0), w, font=font) for w in words]
    total_w = sum(b[2] - b[0] for b in word_boxes) + space_w * max(0, len(words) - 1)
    x = (W - total_w) // 2
    for w, b in zip(words, word_boxes):
        col = (232, 122, 69) if w.strip("?!.,").upper() in accent_words else fill
        # Jemný stín pro čitelnost
        draw.text((x + 3, y + 4), w, font=font, fill=(0, 0, 0))
        draw.text((x, y), w, font=font, fill=col)
        x += (b[2] - b[0]) + space_w


_CARD_CACHE = {}

def compose_ui_card(src_img, zoom, cx, cy):
    sw, sh = src_img.size
    crop_w = int(sw / zoom)
    crop_h = int(sh / zoom)
    x0 = int(max(0, min(sw - crop_w, cx * sw - crop_w / 2)))
    y0 = int(max(0, min(sh - crop_h, cy * sh - crop_h / 2)))
    cropped = src_img.crop((x0, y0, x0 + crop_w, y0 + crop_h))

    card_w = 1000
    card_h = int(card_w * (sh / sw))
    resized = cropped.resize((card_w, card_h), Image.Resampling.BILINEAR).convert("RGBA")

    key = (card_w, card_h)
    if key not in _CARD_CACHE:
        mask = Image.new("L", (card_w, card_h), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, card_w, card_h], radius=28, fill=255)
        border = Image.new("RGBA", (card_w, card_h), (0, 0, 0, 0))
        ImageDraw.Draw(border).rounded_rectangle([0, 0, card_w - 1, card_h - 1], radius=28, outline=(255, 255, 255, 42), width=3)
        _CARD_CACHE[key] = (mask, border)

    mask, border = _CARD_CACHE[key]
    resized.putalpha(mask)
    resized.alpha_composite(border)
    return resized


def draw_track_pills(canvas, y):
    draw = ImageDraw.Draw(canvas)
    items = [("VOICE", (232, 122, 69)), ("SYSTEM", (74, 144, 226)), ("GAME", (62, 142, 99)), ("VIDEO", (236, 238, 242))]
    pill_w, pill_h, gap = 215, 56, 18
    total_w = len(items) * pill_w + (len(items) - 1) * gap
    x0 = (W - total_w) // 2
    for i, (lbl, col) in enumerate(items):
        px = x0 + i * (pill_w + gap)
        draw.rounded_rectangle([px, y, px + pill_w, y + pill_h], radius=14, fill=(24, 26, 32, 235), outline=(*col, 180), width=2)
        tb = draw.textbbox((0, 0), lbl, font=FONT_TAG)
        tw = tb[2] - tb[0]
        th = tb[3] - tb[1]
        draw.text((px + (pill_w - tw) // 2, y + (pill_h - th) // 2 - 4), lbl, font=FONT_TAG, fill=col)


def generate_sfx_and_bgm(total_sec, cut_times):
    sr = 48000
    n = int(total_sec * sr)
    t = np.linspace(0, total_sec, n, endpoint=False)
    bpm = 124.0
    beat_sec = 60.0 / bpm

    audio = np.zeros(n, dtype=np.float32)

    # Moderní punchy kick + sub-bass + hi-hat groove
    k = 0
    while k * beat_sec < total_sec:
        pos = int(k * beat_sec * sr)
        # Kick (0.14s)
        kl = min(int(0.14 * sr), n - pos)
        if kl > 0:
            kt = np.arange(kl) / sr
            freq = 135 * np.exp(-kt * 28) + 42
            kick = np.sin(2 * np.pi * np.cumsum(freq) / sr) * np.exp(-kt * 16) * 0.42
            audio[pos:pos + kl] += kick

        # Off-beat hi-hat
        hh_pos = pos + int(0.5 * beat_sec * sr)
        if hh_pos < n:
            hl = min(int(0.05 * sr), n - hh_pos)
            ht = np.arange(hl) / sr
            hh = np.random.uniform(-1, 1, hl) * np.exp(-ht * 65) * 0.08
            audio[hh_pos:hh_pos + hl] += hh

        # Deep bass pulse
        bl = min(int(beat_sec * 0.9 * sr), n - pos)
        if bl > 0:
            bt = np.arange(bl) / sr
            bass_note = 55.0 if (k % 8 < 4) else (65.41 if k % 8 < 6 else 49.0)
            bass = (np.sin(2 * np.pi * bass_note * bt) + 0.35 * np.sin(4 * np.pi * bass_note * bt)) * np.exp(-bt * 3.5) * 0.16
            audio[pos:pos + bl] += bass
        k += 1

    # Whoosh na každém střihu
    for ct in cut_times:
        cpos = max(0, int((ct - 0.12) * sr))
        wl = min(int(0.24 * sr), n - cpos)
        if wl > 0:
            wt = np.arange(wl) / sr
            env = np.sin(np.pi * wt / 0.24) ** 2
            noise = np.random.uniform(-1, 1, wl)
            # Lowpass-like smoothing
            noise = np.convolve(noise, np.ones(12) / 12, mode="same")
            audio[cpos:cpos + wl] += noise * env * 0.28

    audio = np.clip(audio, -0.95, 0.95)
    pcm = (audio * 32767).astype(np.int16)
    bgm_raw = os.path.join(WORK_DIR, "bgm.pcm")
    pcm.tofile(bgm_raw)
    bgm_wav = os.path.join(WORK_DIR, "bgm.wav")
    subprocess.run([FFMPEG, "-y", "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", bgm_raw, bgm_wav], check=True)
    return bgm_wav


def build():
    vo_files = [os.path.join(VO_DIR, f"vo_{i}.mp3") for i in range(1, 6)]
    vo_durs = [get_audio_duration(f) for f in vo_files]
    print("VO durations:", [round(d, 2) for d in vo_durs])

    # Definice 5 dynamických beatů napojených na reálné záběry
    beats = [
        {
            "clip_dir": os.path.join(RAW_DIR, "01_bento_hero"),
            "dur": vo_durs[0] + 0.16,
            "zoom_start": 1.05, "zoom_end": 1.62,
            "cx_start": 0.50, "cx_end": 0.50,
            "cy_start": 0.42, "cy_end": 0.34,
            "kicker": "STILL USING 2005 SOFTWARE?",
            "headline": "STOP USING OBS.",
            "subline": "Clunky UI & tangled audio tracks",
            "accents": ["OBS."],
        },
        {
            "clip_dir": os.path.join(RAW_DIR, "05_aurora_theme"),
            "dur": vo_durs[1] + 0.14,
            "zoom_start": 1.32, "zoom_end": 1.04,
            "cx_start": 0.52, "cx_end": 0.50,
            "cy_start": 0.72, "cy_end": 0.50,
            "kicker": "NEXT-GEN STUDIO",
            "headline": "MEET KAPTURE",
            "subline": "Ultra-clean dark Bento UI",
            "accents": ["KAPTURE"],
        },
        {
            "clip_dir": os.path.join(RAW_DIR, "02_dual_canvas"),
            "dur": vo_durs[2] + 0.14,
            "zoom_start": 1.06, "zoom_end": 1.60,
            "cx_start": 0.55, "cx_end": 0.76,
            "cy_start": 0.42, "cy_end": 0.34,
            "kicker": "KILLER FEATURE",
            "headline": "16:9 + 9:16 AT ONCE",
            "subline": "YouTube & TikTok simultaneously",
            "accents": ["16:9", "9:16"],
        },
        {
            "clip_dir": os.path.join(RAW_DIR, "03_rec_hud"),
            "dur": vo_durs[3] + 0.18,
            "zoom_start": 1.25, "zoom_end": 1.68,
            "cx_start": 0.48, "cx_end": 0.48,
            "cy_start": 0.65, "cy_end": 0.76,
            "kicker": "MULTI-TRACK ISOLATION",
            "headline": "SEPARATE TRACKS",
            "subline": "Voice, System, Game & Video at 144 FPS",
            "accents": ["SEPARATE", "TRACKS"],
            "show_tracks": True,
        },
        {
            "clip_dir": os.path.join(RAW_DIR, "06_github_download") if os.path.exists(os.path.join(RAW_DIR, "06_github_download")) else os.path.join(RAW_DIR, "04_live_stream"),
            "dur": max(3.6, vo_durs[4] + 0.8),
            "zoom_start": 1.0, "zoom_end": 1.42,
            "cx_start": 0.50, "cx_end": 0.35,
            "cy_start": 0.45, "cy_end": 0.52,
            "kicker": "HOW TO DOWNLOAD",
            "headline": "GET KAPTURE.EXE",
            "subline": "Link in description → Releases → Download",
            "accents": ["KAPTURE.EXE"],
            "is_end": True,
        },
    ]

    total_dur = sum(b["dur"] for b in beats)
    cut_times = []
    acc = 0.0
    for b in beats[:-1]:
        acc += b["dur"]
        cut_times.append(acc)

    # Sestavení kompletní VO stopy s přesným časováním
    vo_concat_inputs = []
    vo_filter = []
    t_offset = 0.0
    for idx, (vf, b) in enumerate(zip(vo_files, beats)):
        vo_concat_inputs.extend(["-i", vf])
        delay_ms = int(t_offset * 1000)
        vo_filter.append(f"[{idx}:a]adelay={delay_ms}|{delay_ms},volume=1.35[v{idx}]")
        t_offset += b["dur"]

    mix_inputs = "".join(f"[v{i}]" for i in range(len(beats)))
    vo_filter.append(f"{mix_inputs}amix=inputs={len(beats)}:normalize=0[vo]")
    vo_full = os.path.join(WORK_DIR, "vo_full.wav")
    subprocess.run([
        FFMPEG, "-y", *vo_concat_inputs,
        "-filter_complex", ";".join(vo_filter),
        "-map", "[vo]", "-ar", "48000", "-ac", "2", vo_full
    ], check=True)

    # Čistý hlas (bez syntetických SFX a hudebního šumu), normalizovaný na -14 LUFS
    audio_master = os.path.join(WORK_DIR, "audio_master.wav")
    subprocess.run([
        FFMPEG, "-y",
        "-i", vo_full,
        "-filter_complex",
        "[0:a]aformat=channel_layouts=stereo:sample_rates=48000,highpass=f=80,acompressor=threshold=-18dB:ratio=3:attack=10:release=120,loudnorm=I=-14:TP=-1.0:LRA=7[out]",
        "-map", "[out]", "-t", f"{total_dur:.3f}", audio_master
    ], check=True)

    # Vykreslení videa (60 FPS) přímo do FFmpeg pipe
    icon_img = Image.open(os.path.join(ROOT, "assets", "icon.png")).convert("RGBA").resize((190, 190), Image.Resampling.LANCZOS)

    vid_silent = os.path.join(WORK_DIR, "video_silent.mp4")
    enc_proc = subprocess.Popen([
        FFMPEG, "-y", "-hide_banner", "-loglevel", "warning",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS),
        "-i", "pipe:0",
        "-c:v", "h264_mf", "-b:v", "14000k", "-pix_fmt", "nv12",
        vid_silent
    ], stdin=subprocess.PIPE)

    for b_idx, b in enumerate(beats):
        pngs = sorted(glob.glob(os.path.join(b["clip_dir"], "*.png")))
        loaded = [Image.open(p).convert("RGB") for p in pngs]
        n_frames = max(1, int(round(b["dur"] * FPS)))

        for f_i in range(n_frames):
            p = f_i / max(1, n_frames - 1)
            e = ease_in_out(p)
            epop = ease_out_cubic(min(1.0, p * 4.5))

            canvas = BACKDROP.copy().convert("RGBA")
            draw = ImageDraw.Draw(canvas)

            # End card lockup v poslední třetině posledního beatu (po ukázce stažení z GitHubu)
            if b.get("is_end") and p > 0.68:
                ep = ease_out_cubic((p - 0.68) / 0.32)
                iy = int(640 + (1 - ep) * 30)
                canvas.alpha_composite(icon_img, ((W - 190) // 2, iy))
                draw_centered_text(draw, iy + 220, "KAPTURE", FONT_HOOK, accent_words=["KAPTURE"])
                draw_centered_text(draw, iy + 320, "Link in description!", FONT_TITLE, accent_words=["DESCRIPTION!"])
                draw_centered_text(draw, iy + 410, "Free Windows EXE • Dual-Canvas • 144 FPS", FONT_TAG, fill=(185, 189, 198))
            else:
                src_idx = min(len(loaded) - 1, int(p * len(loaded)))
                zoom = b["zoom_start"] + (b["zoom_end"] - b["zoom_start"]) * e
                cx = b["cx_start"] + (b["cx_end"] - b["cx_start"]) * e
                cy = b["cy_start"] + (b["cy_end"] - b["cy_start"]) * e

                card = compose_ui_card(loaded[src_idx], zoom, cx, cy)
                cy_pos = int(680 + (1 - epop) * 35)
                canvas.alpha_composite(card, ((W - card.width) // 2, cy_pos))

                # Kicker pilulka nahoře
                ky = int(260 - (1 - epop) * 18)
                draw_centered_text(draw, ky, b["kicker"], FONT_TAG, fill=(232, 122, 69))
                draw_centered_text(draw, ky + 48, b["headline"], FONT_HOOK if b_idx == 0 else FONT_TITLE, accent_words=b["accents"])
                draw_centered_text(draw, ky + 148, b["subline"], FONT_SUB, fill=(185, 189, 198))

                if b.get("show_tracks"):
                    draw_track_pills(canvas, cy_pos + card.height + 42)

            enc_proc.stdin.write(canvas.convert("RGB").tobytes())

    enc_proc.stdin.close()
    enc_proc.wait()

    # Finální mux videa a -14 LUFS audia
    subprocess.run([
        FFMPEG, "-y",
        "-i", vid_silent,
        "-i", audio_master,
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
        "-shortest", "-movflags", "+faststart",
        OUT_VIDEO
    ], check=True)
    print("DONE:", OUT_VIDEO)


if __name__ == "__main__":
    build()
