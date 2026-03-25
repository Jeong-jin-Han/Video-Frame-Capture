<p align="center">
  <img src="icons/icon128.png" width="80" alt="Video Frame Capture" />
</p>

<h1 align="center">Video Frame Capture</h1>

<p align="center">
  Detect meaningful frame changes in any video. Export them as a PDF.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/manifest-v3-orange" alt="Manifest V3" />
</p>

---

Watching a lecture or tutorial? Video Frame Capture monitors a region of the page for meaningful visual changes and automatically saves key frames — then exports them all as a PDF with one click.

---

## Features

| | |
|---|---|
| **Detection window** | Draggable, resizable rectangle overlay — drag the center crosshair to move, drag any edge or corner to resize. Uses pointer capture for smooth drag on all sites |
| **Smart frame detection** | Per-pixel luminance diff — only captures a frame when content inside the zone meaningfully changes |
| **Sensitivity control** | Three levels (Low / Medium / High) to tune how aggressive the change detection is |
| **Frame gallery** | Click any thumbnail to open a full-screen lightbox viewer with filmstrip navigation |
| **Redundant frame removal** | Analyses pixel coverage before export to detect and remove visually redundant frames |
| **Auto-stop on video end** | Automatically stops capturing when the video finishes — works on YouTube and most HTML5 video sites |
| **Sound alert** | Optional audio notification with adjustable volume when capture ends |
| **PDF export** | A4 portrait, A4 landscape, PPT 16:9, or custom mm dimensions |
| **Per-tab isolation** | Each tab has its own detection zone, sensitivity, and captured frames |
| **Single-tab lock** | Only one tab can capture at a time — panel shows a clickable redirect to the active capture tab |
| **Persistent settings** | Detection window position and sensitivity survive panel close and browser restart |
| **Capture stopped banner** | When capture ends, a banner matching the page's top color appears in sync with Chrome's debugging notification disappearing |

---

## How it works

### 1. Position the detection window
When the panel opens, a green rectangle appears on the page. Drag the **crosshair** (center) to move it, or drag any **edge or corner** to resize it. Click **↺ Default Position** to reset.

### 2. Start capturing
Click **▶ Start Capture**. The border turns red. The extension screenshots the detection region every second and compares it to the previous frame using luminance analysis — only saving when content meaningfully changes.

### 3. Review frames
Captured frames appear as thumbnails. Click any thumbnail to open the **lightbox viewer** — navigate with arrow keys or the filmstrip strip at the bottom. Delete unwanted frames with ✕.

### 4. Export as PDF
Optionally enable **Remove redundant** to auto-filter visually similar frames before export. Choose a page size and click **⬇ Export PDF**.

---

## Installation

1. Clone this repo
2. Go to `chrome://extensions` → Enable **Developer mode** → **Load unpacked** → select the repo folder

---

## Tech Stack

| Layer | Technology |
|---|---|
| Platform | Chrome Extension Manifest V3 |
| UI | Vanilla JS + CSS (no framework, no build step) |
| Screenshot | Chrome DevTools Protocol (`Page.captureScreenshot`) via `chrome.debugger` |
| Frame diff | Per-pixel luminance comparison (`0.299R + 0.587G + 0.114B`) on cropped region |
| Drag | Pointer capture API (`setPointerCapture`) for reliable cross-site drag |
| Redundancy analysis | Pixel coverage analysis — detects frames where content is a subset of a later frame |
| Video detection | `ended` event + `timeupdate` fallback for YouTube |
| PDF export | [jsPDF](https://github.com/parallax/jsPDF) v2.5.1 (bundled, no CDN) |
| Sound | Web Audio API oscillator |
| Storage | `chrome.storage.local` (persists across panel close/reopen) |

---

## Privacy

No data is collected, stored, or transmitted. Captured frames are held in memory while the panel is open and are discarded when the tab is closed or frames are cleared — no analytics, no tracking, no third-party data sharing.
