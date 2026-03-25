// Toggle side panel open/close when extension icon is clicked
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// ─── Side panel lifecycle via port ────────────────────────────────────────
// Tracks which tab the panel is currently watching (module-level so onUpdated can use it).
let currentPanelTabId = null;

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'sidepanel') return;

  port.onMessage.addListener(msg => {
    if (msg.type !== 'PANEL_TAB') return;
    const prevTabId = currentPanelTabId;
    currentPanelTabId = msg.tabId;

    if (prevTabId && prevTabId !== currentPanelTabId) {
      chrome.tabs.sendMessage(prevTabId, { type: 'HIDE_OVERLAY' }).catch(() => {});
    }
    if (currentPanelTabId) {
      const otherCapturing = [...tabState.values()].some(s => (s.isCapturing || s.isLocked) && tabState.get(currentPanelTabId) !== s);
      chrome.tabs.sendMessage(currentPanelTabId, { type: 'SHOW_OVERLAY', hideBanner: otherCapturing }).catch(() => {});
    }
  });

  port.onDisconnect.addListener(() => {
    if (currentPanelTabId) {
      const tabId = currentPanelTabId;

      // Stop capture
      const state = tabState.get(tabId);
      if (state) {
        state.isCapturing = false;
        state.prevFrame   = null;
        state.frames      = [];
      }
      detachDebugger(tabId).catch(() => {});
      chrome.tabs.sendMessage(tabId, { type: 'STOP_CAPTURE' }).catch(() => {});
      chrome.tabs.sendMessage(tabId, { type: 'HIDE_OVERLAY' }).catch(() => {});
    }
    currentPanelTabId = null;
  });
});

// ─── Re-inject overlay after page reload ──────────────────────────────────
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== 'complete') return;
  if (tabId !== currentPanelTabId) return;

  // Page reloaded — content script is gone. Re-inject and restore state.
  (async () => {
    const ok = await ensureContentScript(tabId);
    if (!ok) return;

    // Reset in-memory capture state (video is gone after reload)
    const state = getOrCreate(tabId);
    state.isCapturing = false;
    state.isLocked    = false;
    state.prevFrame   = null;
    state.frames      = [];

    const result   = await chrome.storage.local.get('captureSettings');
    const settings = (result.captureSettings || {})[tabId] || {};
    if (settings.rectangle)  state.rectangle  = settings.rectangle;
    if (settings.sensitivity) state.sensitivity = settings.sensitivity;

    await chrome.tabs.sendMessage(tabId, {
      type: 'INIT_STATE',
      tabId,
      rectangle:   state.rectangle,
      sensitivity: state.sensitivity,
      isCapturing: false
    }).catch(() => {});

    const otherCapturing = [...tabState.values()].some(s => (s.isCapturing || s.isLocked) && s !== state);
    await chrome.tabs.sendMessage(tabId, { type: 'SHOW_OVERLAY', hideBanner: otherCapturing }).catch(() => {});
  })();
});

// ─── Per-tab in-memory state ───────────────────────────────────────────────
// Map<tabId, { isCapturing, isLocked, rectangle, dpr, sensitivity, prevFrame, frames[], lastCaptureTime }>
// isLocked: true from START_CAPTURE until EXPORT_DONE or CLEAR_FRAMES — blocks other tabs from capturing
const tabState = new Map();

function getOrCreate(tabId) {
  if (!tabState.has(tabId)) {
    tabState.set(tabId, {
      isCapturing: false,
      isLocked: false,
      rectangle: null,
      dpr: 1,
      sensitivity: 'medium',
      prevFrame: null,   // { data: Uint8ClampedArray, width, height }
      frames: [],
      lastCaptureTime: 0
    });
  }
  return tabState.get(tabId);
}

// ─── Sensitivity thresholds (mean luminance diff per pixel) ───────────────
const THRESHOLDS = { low: 25, medium: 10, high: 4 };

// ─── Pixel diff ───────────────────────────────────────────────────────────
function computeDiff(a, b, pixels) {
  let total = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    const la = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
    const lb = 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
    total += Math.abs(la - lb);
  }
  return total / pixels;
}

// ─── Debugger-based screenshot (works on any tab, background or not) ─────
const debuggerAttached = new Set();

async function ensureDebugger(tabId) {
  if (debuggerAttached.has(tabId)) return;
  await chrome.debugger.attach({ tabId }, '1.3');
  debuggerAttached.add(tabId);
}

async function detachDebugger(tabId) {
  if (!debuggerAttached.has(tabId)) return;
  await chrome.debugger.detach({ tabId }).catch(() => {});
  debuggerAttached.delete(tabId);
}

chrome.debugger.onDetach.addListener(({ tabId }) => {
  debuggerAttached.delete(tabId);
});

async function screenshotTab(tabId) {
  await ensureDebugger(tabId);
  const result = await chrome.debugger.sendCommand(
    { tabId }, 'Page.captureScreenshot', { format: 'jpeg', quality: 85 }
  );
  // result.data is raw base64 — convert to Blob for createImageBitmap
  const binary = atob(result.data);
  const bytes  = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: 'image/jpeg' });
}

// ─── Blob → data URL helper ───────────────────────────────────────────────
async function blobToDataUrl(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes  = new Uint8Array(buffer);
  const mime   = blob.type || 'image/jpeg';
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

// ─── Capture & diff ───────────────────────────────────────────────────────
async function doCapture(tabId, rectangle, dpr, sensitivity) {
  const state = tabState.get(tabId);
  if (!state?.isCapturing) return;

  // Use debugger API — works on background tabs and non-focused windows.
  let blob;
  try {
    blob = await screenshotTab(tabId);
  } catch (e) {
    return;
  }

  let fullBitmap;
  try {
    fullBitmap = await createImageBitmap(blob);
  } catch (e) {
    return;
  }

  const imgW = fullBitmap.width;
  const imgH = fullBitmap.height;

  // Clamp rectangle to image bounds (rect is in CSS px, multiply by dpr)
  const rx = Math.max(0, Math.min(Math.round(rectangle.x * dpr), imgW - 4));
  const ry = Math.max(0, Math.min(Math.round(rectangle.y * dpr), imgH - 4));
  const rw = Math.max(4, Math.min(Math.round(rectangle.width * dpr), imgW - rx));
  const rh = Math.max(4, Math.min(Math.round(rectangle.height * dpr), imgH - ry));

  let cropBitmap;
  try {
    cropBitmap = await createImageBitmap(fullBitmap, rx, ry, rw, rh);
  } catch (e) {
    fullBitmap.close();
    return;
  }
  fullBitmap.close();

  const canvas = new OffscreenCanvas(rw, rh);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(cropBitmap, 0, 0);
  cropBitmap.close();
  const currData = ctx.getImageData(0, 0, rw, rh);

  const isFirstFrame = !state.prevFrame;

  if (
    !isFirstFrame &&
    state.prevFrame.width === rw &&
    state.prevFrame.height === rh
  ) {
    const diff = computeDiff(currData.data, state.prevFrame.data, rw * rh);
    const threshold = THRESHOLDS[sensitivity] || THRESHOLDS.medium;

    if (diff > threshold) {
      const now = Date.now();
      // 2-second cooldown to prevent duplicate captures during transitions
      if (now - state.lastCaptureTime > 2000) {
        state.lastCaptureTime = now;

        const captureBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
        const dataUrl = await blobToDataUrl(captureBlob);
        state.frames.push(dataUrl);

        chrome.runtime.sendMessage({
          type: 'FRAME_CAPTURED',
          dataURL: dataUrl,
          index: state.frames.length - 1,
          tabId
        }).catch(() => {});
      }
    }
  }

  // First tick — capture immediately as the baseline frame
  if (isFirstFrame) {
    state.lastCaptureTime = Date.now();
    const captureBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    const dataUrl = await blobToDataUrl(captureBlob);
    state.frames.push(dataUrl);
    chrome.runtime.sendMessage({
      type: 'FRAME_CAPTURED',
      dataURL: dataUrl,
      index: state.frames.length - 1,
      tabId
    }).catch(() => {});
  }

  state.prevFrame = { data: currData.data.slice(), width: rw, height: rh };
}

// ─── Alert sound ──────────────────────────────────────────────────────────
async function playAlert(volume) {
  const vol = Math.min(1, Math.max(0, volume));
  await chrome.storage.local.set({ _alertVolume: vol });
  await chrome.offscreen.closeDocument().catch(() => {});
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Play alert when video ends or capture completes'
  });
}

// ─── Tab cleanup ──────────────────────────────────────────────────────────
chrome.tabs.onRemoved.addListener((tabId) => {
  detachDebugger(tabId).catch(() => {});
  tabState.delete(tabId);
  chrome.storage.local.get('captureSettings', (result) => {
    const s = result.captureSettings || {};
    delete s[tabId];
    chrome.storage.local.set({ captureSettings: s });
  });
});

// ─── Content script injection ─────────────────────────────────────────────
async function ensureContentScript(tabId) {
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { type: 'GET_RUNNING_STATE' });
    if (resp?.alive) return true;
  } catch (e) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => { window.__videoCaptureInjected = false; }
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });
    return true;
  } catch (e) {
    return false;
  }
}

function saveTabSettings(tabId, updates) {
  chrome.storage.local.get('captureSettings', (result) => {
    const s = result.captureSettings || {};
    s[tabId] = { ...s[tabId], ...updates };
    chrome.storage.local.set({ captureSettings: s });
  });
}

// ─── Message listener ─────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  if (message.type === 'GET_MY_TAB_ID') {
    sendResponse({ tabId: sender.tab?.id });
    return true;
  }

  if (message.type === 'GET_ACTIVE_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      sendResponse({ tab: tabs[0] || null });
    });
    return true;
  }

  if (message.type === 'INJECT_AND_INIT') {
    const { tabId } = message;
    (async () => {
      const ok = await ensureContentScript(tabId);
      if (!ok) { sendResponse({ ok: false }); return; }

      const result = await chrome.storage.local.get('captureSettings');
      const settings = (result.captureSettings || {})[tabId] || {};

      const state = getOrCreate(tabId);
      if (settings.rectangle) state.rectangle = settings.rectangle;
      if (settings.sensitivity) state.sensitivity = settings.sensitivity;

      await chrome.tabs.sendMessage(tabId, {
        type: 'INIT_STATE',
        tabId,
        rectangle: state.rectangle,
        sensitivity: state.sensitivity,
        isCapturing: state.isCapturing
      }).catch(() => {});

      sendResponse({
        ok: true,
        rectangle: state.rectangle,
        sensitivity: state.sensitivity,
        isCapturing: state.isCapturing,
        frameCount: state.frames.length,
        soundEnabled: settings.soundEnabled ?? false,
        soundVolume: settings.soundVolume ?? 0.7
      });
    })();
    return true;
  }

  if (message.type === 'GET_CAPTURING_TAB') {
    const excludeTabId = message.excludeTabId;
    for (const [tabId, state] of tabState.entries()) {
      if ((state.isCapturing || state.isLocked) && tabId !== excludeTabId) {
        chrome.tabs.get(tabId, tab => {
          if (chrome.runtime.lastError || !tab) {
            sendResponse({ tabId, title: 'Another tab' });
          } else {
            sendResponse({ tabId, title: tab.title || tab.url || 'Another tab' });
          }
        });
        return true;
      }
    }
    sendResponse({ tabId: null });
    return false;
  }

  if (message.type === 'DO_CAPTURE') {
    const { tabId, rectangle, dpr, sensitivity } = message;
    if (!tabId) return false;
    const state = getOrCreate(tabId);
    state.rectangle = rectangle;
    state.dpr = dpr;
    doCapture(tabId, rectangle, dpr, sensitivity).catch(() => {});
    return false;
  }

  if (message.type === 'START_CAPTURE') {
    const { tabId, sensitivity } = message;
    const state = getOrCreate(tabId);
    state.isCapturing = true;
    state.isLocked    = true;
    state.sensitivity = sensitivity || state.sensitivity;
    state.prevFrame = null;
    state.lastCaptureTime = 0;
    saveTabSettings(tabId, { sensitivity: state.sensitivity });
    ensureDebugger(tabId).catch(() => {});
    chrome.tabs.sendMessage(tabId, { type: 'START_CAPTURE', sensitivity: state.sensitivity }).catch(() => {});
    // Hide the debug bar on any other tab the panel is watching
    if (currentPanelTabId && currentPanelTabId !== tabId) {
      chrome.tabs.sendMessage(currentPanelTabId, { type: 'HIDE_DEBUG_BAR' }).catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'STOP_CAPTURE') {
    const { tabId } = message;
    const state = tabState.get(tabId);
    if (state) state.isCapturing = false;
    detachDebugger(tabId).catch(() => {});
    chrome.tabs.sendMessage(tabId, { type: 'STOP_CAPTURE' }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'GET_FRAMES') {
    const { tabId } = message;
    const state = tabState.get(tabId);
    sendResponse({ frames: state?.frames || [] });
    return false;
  }

  if (message.type === 'DELETE_FRAME') {
    const { tabId, index } = message;
    const state = tabState.get(tabId);
    if (state) state.frames.splice(index, 1);
    sendResponse({ ok: true, frameCount: state?.frames.length || 0 });
    return false;
  }

  if (message.type === 'CLEAR_FRAMES') {
    const { tabId } = message;
    const state = tabState.get(tabId);
    if (state) { state.frames = []; state.isLocked = false; }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'EXPORT_DONE') {
    const { tabId } = message;
    const state = tabState.get(tabId);
    if (state) state.isLocked = false;
    return false;
  }

  if (message.type === 'SET_SENSITIVITY') {
    const { tabId, sensitivity } = message;
    const state = getOrCreate(tabId);
    state.sensitivity = sensitivity;
    saveTabSettings(tabId, { sensitivity });
    chrome.tabs.sendMessage(tabId, { type: 'SET_SENSITIVITY', sensitivity }).catch(() => {});
    return false;
  }

  if (message.type === 'RESET_RECT') {
    const { tabId } = message;
    const state = getOrCreate(tabId);
    state.rectangle = null;
    saveTabSettings(tabId, { rectangle: null });
    chrome.tabs.sendMessage(tabId, { type: 'RESET_RECT' }).catch(() => {});
    return false;
  }

  if (message.type === 'RECT_CHANGED') {
    const tabId = sender.tab?.id;
    if (tabId) {
      const state = getOrCreate(tabId);
      state.rectangle = message.rectangle;
      saveTabSettings(tabId, { rectangle: message.rectangle });
    }
    return false;
  }

  if (message.type === 'PLAY_ALERT') {
    playAlert(message.volume ?? 0.7).catch(() => {});
    return false;
  }

  if (message.type === 'SAVE_SOUND_SETTINGS') {
    saveTabSettings(message.tabId, {
      soundEnabled: message.soundEnabled,
      soundVolume: message.soundVolume
    });
    return false;
  }
});
