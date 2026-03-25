// Guard against double injection
if (!window.__videoCaptureInjected) {
window.__videoCaptureInjected = true;

// Fetch this tab's ID from background immediately — don't wait for INIT_STATE
chrome.runtime.sendMessage({ type: 'GET_MY_TAB_ID' }, resp => {
  if (resp?.tabId) window.__vcapTabId = resp.tabId;
});

let isCapturing = false;
let captureTimer = null;
let rectangle = null;    // { x, y, width, height } in CSS viewport pixels — set after DOM ready
let sensitivity = 'medium';

// ─── Default rectangle (centered in viewport) ─────────────────────────────
function defaultRectangle() {
  const w = Math.min(420, Math.round(window.innerWidth * 0.6));
  const h = Math.min(280, Math.round(window.innerHeight * 0.5));
  return {
    x: Math.round((window.innerWidth - w) / 2),
    y: Math.round((window.innerHeight - h) / 2),
    width: w,
    height: h
  };
}

// ─── Debug notification banner — pushes page content down like the Chrome debug bar ──
let savedBodyTransform = '';

// Detect Chrome's notification bar height by watching viewport resize.
// When Chrome shows "Started debugging", innerHeight shrinks by exactly the bar height.
let __vcapBaseH     = window.innerHeight;
let __vcapChromeBarH = 0;   // 0 = not yet measured
window.addEventListener('resize', () => {
  const h = window.innerHeight;
  if (h < __vcapBaseH - 10) {
    __vcapChromeBarH = Math.round(__vcapBaseH - h);  // Chrome bar appeared
  } else {
    __vcapBaseH = Math.max(__vcapBaseH, h);            // window grew — update baseline
  }
}, { passive: true });

// Sample the dominant background color from the top of the page
function sampleTopColor() {
  const isOpaque = bg => bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
  const xs = [0.5, 0.25, 0.75, 0.1, 0.9].map(r => Math.round(window.innerWidth * r));
  for (const x of xs) {
    let el = document.elementFromPoint(x, 4);
    while (el && el !== document.documentElement) {
      const bg = getComputedStyle(el).backgroundColor;
      if (isOpaque(bg)) return bg;
      el = el.parentElement;
    }
  }
  // Header elements may be transparent — fall back to body/html background
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  if (isOpaque(bodyBg)) return bodyBg;
  const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
  if (isOpaque(htmlBg)) return htmlBg;
  return '#292b2d';
}

const debugBar = document.createElement('div');
debugBar.id = '__vcap_debugbar';
debugBar.style.cssText = [
  'position:fixed', 'top:0', 'left:0', 'right:0',
  'z-index:2147483647',
  'display:none',
  'pointer-events:none'
].join(';');
document.documentElement.appendChild(debugBar);

function showDebugBar() {
  debugBar.style.background = sampleTopColor();
  debugBar.style.height = (__vcapChromeBarH > 20 ? __vcapChromeBarH : 48) + 'px';
  debugBar.style.display = 'block';
  const h = debugBar.getBoundingClientRect().height;
  // translateY on body shifts ALL content (including position:fixed children)
  // because transform creates a new containing block for fixed descendants
  savedBodyTransform = document.body.style.transform;
  document.body.style.transform = `translateY(${h}px)`;
}

function hideDebugBar() {
  debugBar.style.display = 'none';
  document.body.style.transform = savedBodyTransform;
}

// ─── Overlay & rectangle DOM ──────────────────────────────────────────────
const overlay = document.createElement('div');
overlay.id = '__vcap_overlay';
overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:2147483646;';

const rectEl = document.createElement('div');
rectEl.id = '__vcap_rect';
overlay.appendChild(rectEl);

// Label inside rectangle
const label = document.createElement('div');
label.style.cssText = [
  'position:absolute', 'bottom:4px', 'right:6px',
  'font-size:10px', 'font-family:monospace', 'font-weight:bold',
  'color:#fff', 'text-shadow:0 1px 3px rgba(0,0,0,0.9)',
  'pointer-events:none', 'user-select:none', 'letter-spacing:0.5px'
].join(';');
rectEl.appendChild(label);

// Center crosshair — move handle (hidden while capturing)
const crosshair = document.createElement('div');
crosshair.id = '__vcap_crosshair';
const chH = document.createElement('div');  // horizontal bar
const chV = document.createElement('div');  // vertical bar
crosshair.appendChild(chH);
crosshair.appendChild(chV);
rectEl.appendChild(crosshair);

const CORNER_ZONE = 22;   // px from corner to treat as diagonal resize

// Four thin border strips used for drag — interior stays click-through always
const STRIP_THICKNESS = 10;
const strips = ['top','right','bottom','left'].map(side => {
  const el = document.createElement('div');
  el.dataset.strip = side;
  el.style.cssText = 'position:absolute;pointer-events:all;cursor:move;';
  rectEl.appendChild(el);
  return el;
});

function updateDisplay() {
  const color = isCapturing ? '#ef4444' : '#22c55e';
  const bg    = isCapturing ? 'rgba(239,68,68,0.06)' : 'rgba(34,197,94,0.06)';
  const T     = STRIP_THICKNESS;

  // rectEl is always pointer-events:none — interior is always click-through
  rectEl.style.cssText = [
    'position:absolute',
    `left:${rectangle.x}px`, `top:${rectangle.y}px`,
    `width:${rectangle.width}px`, `height:${rectangle.height}px`,
    `border:2px solid ${color}`,
    'box-sizing:border-box',
    `background:${bg}`,
    'pointer-events:none'
  ].join(';');

  label.textContent = isCapturing ? '● REC' : '○ PEEK';
  label.style.color = color;

  // Border strips: resize only — disabled while capturing
  const stripPE = isCapturing ? 'none' : 'all';
  const stripStyles = [
    `top:0;left:0;right:0;height:${T}px`,
    `top:0;right:0;bottom:0;width:${T}px`,
    `bottom:0;left:0;right:0;height:${T}px`,
    `top:0;left:0;bottom:0;width:${T}px`
  ];
  const sideCursors = ['n-resize', 'e-resize', 's-resize', 'w-resize'];
  strips.forEach((s, i) => {
    s.style.cssText = `position:absolute;cursor:${sideCursors[i]};pointer-events:${stripPE};${stripStyles[i]}`;
  });

  // Crosshair: visible only when idle (green), hidden while capturing (red)
  crosshair.style.cssText = [
    'position:absolute', 'left:50%', 'top:50%',
    'transform:translate(-50%,-50%)',
    'width:32px', 'height:32px',
    `display:${isCapturing ? 'none' : 'block'}`,
    'cursor:move', 'pointer-events:all', 'z-index:1'
  ].join(';');
  chH.style.cssText = `position:absolute;top:50%;left:0;right:0;height:2px;background:${color};transform:translateY(-50%);pointer-events:none`;
  chV.style.cssText = `position:absolute;left:50%;top:0;bottom:0;width:2px;background:${color};transform:translateX(-50%);pointer-events:none`;

}

// Overlay starts hidden — only shown while the side panel is open
overlay.style.display = 'none';
rectangle = defaultRectangle();
document.documentElement.appendChild(overlay);

// ─── Drag & resize ────────────────────────────────────────────────────────
const MIN_SIZE = 40;
const LERP     = 0.18;   // damping per frame — lower = slower/smoother
let drag        = null;
let displayRect = null;  // interpolated rect used for rendering
let animating   = false;

function getCursorForDir(dir) {
  const map = { n:'n-resize', s:'s-resize', e:'e-resize', w:'w-resize',
                nw:'nw-resize', ne:'ne-resize', sw:'sw-resize', se:'se-resize' };
  return map[dir] || 'move';
}

// Returns corner resize direction if cursor is near a corner, else null
function getCornerDir(clientX, clientY) {
  const r = rectangle;
  const nearL = clientX - r.x             < CORNER_ZONE;
  const nearR = r.x + r.width  - clientX  < CORNER_ZONE;
  const nearT = clientY - r.y             < CORNER_ZONE;
  const nearB = r.y + r.height - clientY  < CORNER_ZONE;
  if (nearT && nearL) return 'nw';
  if (nearT && nearR) return 'ne';
  if (nearB && nearL) return 'sw';
  if (nearB && nearR) return 'se';
  return null;
}

// [top, right, bottom, left] → resize side directions
const STRIP_SIDES = ['n', 'e', 's', 'w'];

function applyDragMove(clientX, clientY) {
  const dx = clientX - drag.sx;
  const dy = clientY - drag.sy;
  const o  = drag.orig;
  if (drag.type === 'move') {
    rectangle = { ...o, x: o.x + dx, y: o.y + dy };
    // Direct DOM update for move — no lag
    if (displayRect) { displayRect.x = rectangle.x; displayRect.y = rectangle.y; }
    updateRectPosition();
  } else {
    let { x, y, width, height } = o;
    const d = drag.dir;
    if (d.includes('e')) width  = Math.max(MIN_SIZE, o.width + dx);
    if (d.includes('s')) height = Math.max(MIN_SIZE, o.height + dy);
    if (d.includes('w')) { width = Math.max(MIN_SIZE, o.width - dx); x = (width === MIN_SIZE) ? o.x + o.width - MIN_SIZE : o.x + dx; }
    if (d.includes('n')) { height = Math.max(MIN_SIZE, o.height - dy); y = (height === MIN_SIZE) ? o.y + o.height - MIN_SIZE : o.y + dy; }
    rectangle = { x, y, width, height };
  }
}

function endDrag() {
  if (drag) {
    drag = null;
    try { chrome.runtime.sendMessage({ type: 'RECT_CHANGED', rectangle }).catch(() => {}); } catch (_e) {}
  }
}

// ── Strips (resize) — pointer capture so events stay on this element ──────
strips.forEach((strip, i) => {
  const side = STRIP_SIDES[i];

  strip.addEventListener('mousemove', e => {
    if (isCapturing) return;
    const dir = getCornerDir(e.clientX, e.clientY) || side;
    strip.style.cursor = getCursorForDir(dir);
  });

  strip.addEventListener('pointerdown', e => {
    if (isCapturing) return;
    e.preventDefault();
    strip.setPointerCapture(e.pointerId);
    const dir = getCornerDir(e.clientX, e.clientY) || side;
    displayRect = { ...rectangle };
    drag = { type: 'resize', dir, sx: e.clientX, sy: e.clientY, orig: { ...rectangle } };
    startAnimation();
  });
  strip.addEventListener('pointermove', e => {
    if (!drag) return;
    applyDragMove(e.clientX, e.clientY);
  });
  strip.addEventListener('pointerup',     endDrag);
  strip.addEventListener('pointercancel', endDrag);
});

// ── Crosshair (move) — pointer capture so events stay on this element ─────
crosshair.addEventListener('pointerdown', e => {
  e.preventDefault();
  crosshair.setPointerCapture(e.pointerId);
  displayRect = { ...rectangle };
  drag = { type: 'move', sx: e.clientX, sy: e.clientY, orig: { ...rectangle } };
  startAnimation();
});
crosshair.addEventListener('pointermove', e => {
  if (!drag) return;
  applyDragMove(e.clientX, e.clientY);
});
crosshair.addEventListener('pointerup',     endDrag);
crosshair.addEventListener('pointercancel', endDrag);

// Fallback: clear stuck drag if window loses focus
window.addEventListener('blur', endDrag);

// Lerp animation — smoothly interpolates displayRect toward rectangle
function updateRectPosition() {
  if (!displayRect) return;
  rectEl.style.left   = Math.round(displayRect.x)      + 'px';
  rectEl.style.top    = Math.round(displayRect.y)       + 'px';
  rectEl.style.width  = Math.round(displayRect.width)   + 'px';
  rectEl.style.height = Math.round(displayRect.height)  + 'px';
}

function startAnimation() {
  if (animating) return;
  animating = true;
  requestAnimationFrame(animStep);
}

function animStep() {
  if (!displayRect) { animating = false; return; }
  let settled = true;

  if (drag?.type === 'move') {
    // Move: track mouse directly — no lag
    displayRect.x      = rectangle.x;
    displayRect.y      = rectangle.y;
    displayRect.width  = rectangle.width;
    displayRect.height = rectangle.height;
  } else {
    // Resize: lerp for smooth edge animation
    ['x', 'y', 'width', 'height'].forEach(k => {
      const diff = rectangle[k] - displayRect[k];
      if (Math.abs(diff) > 0.3) {
        displayRect[k] += diff * LERP;
        settled = false;
      } else {
        displayRect[k] = rectangle[k];
      }
    });
  }

  updateRectPosition();
  if (!settled || drag) {
    requestAnimationFrame(animStep);
  } else {
    animating = false;
  }
}

// ─── Capture heartbeat ────────────────────────────────────────────────────
function startCapturing() {
  if (captureTimer) return;
  captureTimer = setInterval(() => {
    if (!isCapturing || !rectangle || !window.__vcapTabId) return;
    try {
      chrome.runtime.sendMessage({
        type: 'DO_CAPTURE',
        tabId: window.__vcapTabId,
        rectangle,
        dpr: window.devicePixelRatio || 1,
        sensitivity
      }).catch(() => {});
    } catch (_e) {
      // Extension context invalidated (e.g. extension reloaded) — stop the interval
      clearInterval(captureTimer);
      captureTimer = null;
    }
  }, 1000);
}

function stopCapturing() {
  if (captureTimer) {
    clearInterval(captureTimer);
    captureTimer = null;
  }
}

// ─── Video ended detection ────────────────────────────────────────────────
const attachedVideos = new WeakSet();
let videoEndedFired = false; // debounce: fire once per playback

function fireVideoEnded() {
  if (videoEndedFired) return;
  videoEndedFired = true;
  try {
    chrome.runtime.sendMessage({
      type: 'VIDEO_ENDED',
      tabId: window.__vcapTabId
    }).catch(() => {});
  } catch (_e) {}
  // Reset after 3s so a replayed video can trigger again
  setTimeout(() => { videoEndedFired = false; }, 3000);
}

function attachVideoListeners() {
  document.querySelectorAll('video').forEach(v => {
    if (attachedVideos.has(v)) return;
    attachedVideos.add(v);

    // Standard ended event
    v.addEventListener('ended', fireVideoEnded);

    // timeupdate fallback for YouTube (ended event unreliable)
    v.addEventListener('timeupdate', () => {
      if (v.duration && !v.paused && v.currentTime >= v.duration - 0.5) {
        fireVideoEnded();
      }
    });

    // Reset debounce when video is replayed
    v.addEventListener('play', () => { videoEndedFired = false; });
  });
}

setInterval(attachVideoListeners, 2000);

// ─── Message listener ─────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  if (msg.type === 'GET_RUNNING_STATE') {
    sendResponse({ alive: true, isCapturing, rectangle, sensitivity });
    return true;
  }

  if (msg.type === 'INIT_STATE') {
    window.__vcapTabId = msg.tabId;
    rectangle = msg.rectangle || defaultRectangle();
    sensitivity = msg.sensitivity || 'medium';
    if (msg.isCapturing) {
      isCapturing = true;
      startCapturing();
    }
    updateDisplay();
    attachVideoListeners();
  }

  if (msg.type === 'START_CAPTURE') {
    isCapturing = true;
    if (msg.sensitivity) sensitivity = msg.sensitivity;
    hideDebugBar();  // dismiss banner when capture starts
    updateDisplay();
    startCapturing();
  }

  if (msg.type === 'STOP_CAPTURE') {
    isCapturing = false;
    updateDisplay();
    stopCapturing();
    if (overlay.style.display !== 'none') {
      // Wait for Chrome's debugging bar to disappear (innerHeight returns to baseline)
      // before showing our banner so both never appear at the same time
      const waitForBarGone = () => {
        if (window.innerHeight >= __vcapBaseH - 5) {
          showDebugBar();
        } else {
          requestAnimationFrame(waitForBarGone);
        }
      };
      requestAnimationFrame(waitForBarGone);
    }
  }

  if (msg.type === 'HIDE_DEBUG_BAR') {
    hideDebugBar();
  }

  if (msg.type === 'SET_SENSITIVITY') {
    sensitivity = msg.sensitivity;
  }

  if (msg.type === 'RESET_RECT') {
    rectangle = defaultRectangle();
    updateDisplay();
    try { chrome.runtime.sendMessage({ type: 'RECT_CHANGED', rectangle }).catch(() => {}); } catch (_e) {}
  }

  if (msg.type === 'SHOW_OVERLAY') {
    overlay.style.display = '';
    if (!isCapturing && !msg.hideBanner) showDebugBar();
    updateDisplay();
  }

  if (msg.type === 'HIDE_OVERLAY') {
    overlay.style.display = 'none';
    hideDebugBar();
  }
});

} // end guard
