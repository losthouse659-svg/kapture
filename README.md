# Kapture (Kadr Studio)

Moderní desktopová aplikace pro nahrávání obrazovky, her a živé vysílání (RTMP) v **OBS-style Bento UI**, navržená pro minimální dopad na FPS a čistou práci s vrstvami i zvukem.

---

## ✨ Hlavní funkce
- **Rozlišení & FPS**: `720p`, `1080p`, `1440p`, `4K UHD`, `2480p` i nativní vertikální `9:16` (`1080×1920` / `2160×3840`) při `24 / 30 / 60 / 120 / 144 FPS`.
- **Hardwarové enkodéry**: NVIDIA NVENC (`H.264 / HEVC / AV1`), Windows MediaFoundation HW (`h264_mf` / `hevc_mf`), AMD AMF, Intel QSV + přímý DXGI / WGC záznam.
- **Dual-Canvas (16:9 + 9:16 současně)**: Nahrávej na šířku pro YouTube a zároveň ukládej připravený vertikální výřez pro TikTok / Reels / Shorts.
- **Oddělené audio stopy (WASAPI)**: Samostatné řízení a záznam mikrofonu, systémového zvuku a konkrétní hry/aplikace.
- **Záznam pouze vybrané aplikace**: Zachycení konkrétního okna/hry, webkamery (s Chroma Key a lokálním AI oddělením pozadí), obrázku i textu.
- **Pauza záznamu (`F11`), Replay Buffer (`F12`), Screenshot (`F9`) & Živé vysílání (RTMP)** na Twitch, YouTube Live a Kick.
- **3 Témata vzhledu**: *Kapture Bento Dark*, *Kadr Aurora Glass*, *OLED Pure Black*.

---

## 📥 Jak stáhnout a spustit (Návod / Tutorial)

### Možnost 1: Hotový Windows EXE (Nejrychlejší)
1. Přejdi na stránku **[Releases](../../releases/latest)** v tomto repozitáři.
2. Stáhni soubor **`Kapture-Windows-x64.zip`**.
3. Rozbal archiv kamkoliv do počítače (např. `C:\Programy\Kapture\`).
4. Spusť **`Kapture.exe`**.
5. *(Volitelné)* Pro hardwarové enkódování nainstaluj FFmpeg, pokud ho ještě nemáš v `PATH`:
   ```powershell
   winget install Gyan.FFmpeg
   ```

### Možnost 2: Spuštění ze zdrojového kódu (Pro vývojáře)
```bash
git clone https://github.com/losthouse659-svg/kapture.git
cd kapture
npm install
npm start
```

Sestavení vlastního `.exe`:
```bash
npm run build:exe
```

---

## ⌨️ Globální klávesové zkratky (fungují i ve hře)
| Zkratka | Akce |
| :--- | :--- |
| **`F9`** | Okamžitý Screenshot (PNG do `Videos\Kadr\Screenshots`) |
| **`F10`** | Spustit / Zastavit záznam |
| **`F11`** | Pozastavit / Pokračovat v záznamu |
| **`F12`** | Uložit okamžitý Replay klip (Replay Buffer) |
