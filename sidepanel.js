// ─── Port (tracks panel open/close for overlay visibility) ───────────────────
const panelPort = chrome.runtime.connect({ name: 'sidepanel' });

function notifyPanelTab(tabId) {
  panelPort.postMessage({ type: 'PANEL_TAB', tabId });
}

// ─── State ────────────────────────────────────────────────────────────────────
let currentTabId  = null;
let isCapturing   = false;
let sensitivity   = 'medium';
let pageSize      = 'a4p';
let soundEnabled  = false;
let soundVolume   = 0.7;
let frames        = []; // array of data URLs (loaded from background on panel open)

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const statusDot       = document.getElementById('statusDot');
const statusText      = document.getElementById('statusText');
const themeBtn        = document.getElementById('themeBtn');
const soundBtn        = document.getElementById('soundBtn');
const volumeSlider    = document.getElementById('volumeSlider');
const volumeVal       = document.getElementById('volumeVal');
const helpBtn         = document.getElementById('helpBtn');
const helpModal       = document.getElementById('helpModal');
const closeHelp       = document.getElementById('closeHelp');
const tooltipEl       = document.getElementById('tooltip');
const sensBtns        = document.getElementById('sensBtns');
const resetRectBtn    = document.getElementById('resetRectBtn');
const captureToggleBtn      = document.getElementById('captureToggleBtn');
const captureElsewhereMsg   = document.getElementById('captureElsewhereMsg');
const framesGrid      = document.getElementById('framesGrid');
const frameCountEl    = document.getElementById('frameCount');
const emptyMsg        = document.getElementById('emptyMsg');
const clearAllBtn     = document.getElementById('clearAllBtn');
const exportCard      = document.getElementById('exportCard');
const pageSizeBtns    = document.getElementById('pageSizeBtns');
const manualInputs    = document.getElementById('manualInputs');
const manualW         = document.getElementById('manualW');
const manualH         = document.getElementById('manualH');
const exportBtn           = document.getElementById('exportBtn');
const exportStatus        = document.getElementById('exportStatus');
const filenameInput       = document.getElementById('filenameInput');
const clearFilename       = document.getElementById('clearFilename');
const redundantToggle     = document.getElementById('redundantToggle');
const redundancyModal     = document.getElementById('redundancyModal');
const redundancyBody      = document.getElementById('redundancyBody');
const redundancyConfirm   = document.getElementById('redundancyConfirm');
const redundancyExportAll = document.getElementById('redundancyExportAll');
const closeRedundancy     = document.getElementById('closeRedundancy');
const lightbox            = document.getElementById('lightbox');
const lightboxImg         = document.getElementById('lightboxImg');
const lightboxClose       = document.getElementById('lightboxClose');
const lightboxPrev        = document.getElementById('lightboxPrev');
const lightboxNext        = document.getElementById('lightboxNext');
const lightboxCounter     = document.getElementById('lightboxCounter');
const lightboxStrip       = document.getElementById('lightboxStrip');

// ─── Lightbox ─────────────────────────────────────────────────────────────────
let lightboxIndex = 0;

function openLightbox(index) {
  lightboxIndex = index;
  buildStrip();
  showLightboxFrame();
  lightbox.classList.remove('hidden');
}

function buildStrip() {
  lightboxStrip.innerHTML = '';
  frames.forEach((url, i) => {
    const t = document.createElement('div');
    t.className = 'strip-thumb';
    t.dataset.idx = i;
    const img = document.createElement('img');
    img.src = url;
    img.alt = `Frame ${i + 1}`;
    t.appendChild(img);
    t.addEventListener('click', () => { lightboxIndex = i; showLightboxFrame(); });
    lightboxStrip.appendChild(t);
  });
}

function showLightboxFrame() {
  lightboxImg.src = frames[lightboxIndex];
  lightboxImg.alt = `Frame ${lightboxIndex + 1}`;
  lightboxCounter.textContent = `${lightboxIndex + 1} / ${frames.length}`;
  lightboxPrev.disabled = lightboxIndex === 0;
  lightboxNext.disabled = lightboxIndex === frames.length - 1;
  // Update active strip thumb and scroll it into view
  lightboxStrip.querySelectorAll('.strip-thumb').forEach((t, i) => {
    t.classList.toggle('active', i === lightboxIndex);
  });
  const activeThumb = lightboxStrip.querySelector('.strip-thumb.active');
  if (activeThumb) activeThumb.scrollIntoView({ inline: 'center', behavior: 'smooth', block: 'nearest' });
}

function closeLightbox() {
  lightbox.classList.add('hidden');
  lightboxImg.src = '';
}

lightboxClose.addEventListener('click', closeLightbox);
lightbox.addEventListener('click', e => { if (e.target === lightbox) closeLightbox(); });
lightboxPrev.addEventListener('click', () => { if (lightboxIndex > 0) { lightboxIndex--; showLightboxFrame(); } });
lightboxNext.addEventListener('click', () => { if (lightboxIndex < frames.length - 1) { lightboxIndex++; showLightboxFrame(); } });

document.addEventListener('keydown', e => {
  if (lightbox.classList.contains('hidden')) return;
  if (e.key === 'Escape')      closeLightbox();
  if (e.key === 'ArrowLeft'  && lightboxIndex > 0)               { lightboxIndex--; showLightboxFrame(); }
  if (e.key === 'ArrowRight' && lightboxIndex < frames.length - 1) { lightboxIndex++; showLightboxFrame(); }
});

// ─── Status ───────────────────────────────────────────────────────────────────
function setStatus(state, text) {
  statusDot.className = `status-dot ${state}`;
  statusText.textContent = text;
}

// ─── Theme ────────────────────────────────────────────────────────────────────
const moonSVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
const sunSVG  = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;

function applyTheme(light) {
  document.body.classList.toggle('light', light);
  themeBtn.innerHTML = light ? moonSVG : sunSVG;
  themeBtn.dataset.tooltip = light ? 'Switch to dark mode' : 'Switch to light mode';
}

const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)');
applyTheme(!systemPrefersDark.matches);

themeBtn.addEventListener('click', () => {
  applyTheme(!document.body.classList.contains('light'));
});

// ─── Tooltip ─────────────────────────────────────────────────────────────────
document.addEventListener('mouseover', e => {
  const el = e.target.closest('[data-tooltip]');
  if (!el) return;
  tooltipEl.textContent = el.dataset.tooltip;
  tooltipEl.style.visibility = 'hidden';
  tooltipEl.classList.remove('hidden');
  const r  = el.getBoundingClientRect();
  const tw = tooltipEl.offsetWidth;
  tooltipEl.style.left = Math.max(8, Math.min(r.left + r.width / 2 - tw / 2, window.innerWidth - tw - 8)) + 'px';
  tooltipEl.style.top  = (r.bottom + 6) + 'px';
  tooltipEl.style.visibility = 'visible';
});
document.addEventListener('mouseout', e => {
  if (e.target.closest('[data-tooltip]')) tooltipEl.classList.add('hidden');
});

// ─── Sound ────────────────────────────────────────────────────────────────────
// Play alert directly via AudioContext in the panel — same approach as auto_click.
// No offscreen/background needed since the panel is always open when video ends.
function maybePlayAlert() {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx  = new AudioCtx();
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(soundVolume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.4);
  } catch (e) {}
}

function updateSoundUI() {
  soundBtn.classList.toggle('sound-on',  soundEnabled);
  soundBtn.classList.toggle('sound-off', !soundEnabled);
  volumeSlider.value = Math.round(soundVolume * 100);
  volumeVal.textContent = Math.round(soundVolume * 100) + '%';
}

soundBtn.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  updateSoundUI();
  saveSoundSettings();
});

// Volume popup — show on hover, auto-hide after 2500ms (matches auto_click)
const soundWrapper = soundBtn.closest('.sound-wrapper');
const volumePopup  = soundWrapper.querySelector('.volume-popup');
let volumeHideTimer = null;

function showVolumePopup() {
  clearTimeout(volumeHideTimer);
  volumePopup.classList.add('visible');
}
function scheduleHideVolumePopup() {
  clearTimeout(volumeHideTimer);
  volumeHideTimer = setTimeout(() => volumePopup.classList.remove('visible'), 2500);
}

soundWrapper.addEventListener('mouseenter', showVolumePopup);
soundWrapper.addEventListener('mouseleave', scheduleHideVolumePopup);
volumePopup.addEventListener('mouseenter', showVolumePopup);
volumePopup.addEventListener('mouseleave', scheduleHideVolumePopup);
document.addEventListener('click', e => {
  if (!soundWrapper.contains(e.target)) {
    clearTimeout(volumeHideTimer);
    volumePopup.classList.remove('visible');
  }
});

volumeSlider.addEventListener('input', () => {
  soundVolume = parseInt(volumeSlider.value) / 100;
  volumeVal.textContent = volumeSlider.value + '%';
  saveSoundSettings();
});

function saveSoundSettings() {
  if (!currentTabId) return;
  chrome.runtime.sendMessage({
    type: 'SAVE_SOUND_SETTINGS',
    tabId: currentTabId,
    soundEnabled,
    soundVolume
  });
}

// ─── Help modal ───────────────────────────────────────────────────────────────
helpBtn.addEventListener('click', () => helpModal.classList.remove('hidden'));
closeHelp.addEventListener('click', () => helpModal.classList.add('hidden'));
helpModal.addEventListener('click', e => { if (e.target === helpModal) helpModal.classList.add('hidden'); });

// ─── Sensitivity ─────────────────────────────────────────────────────────────
sensBtns.addEventListener('click', e => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  sensitivity = btn.dataset.sens;
  sensBtns.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b === btn));
  if (currentTabId) {
    chrome.runtime.sendMessage({ type: 'SET_SENSITIVITY', tabId: currentTabId, sensitivity });
  }
});

function setSensitivityUI(s) {
  sensitivity = s || 'medium';
  sensBtns.querySelectorAll('.seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.sens === sensitivity);
  });
}

// ─── Reset rectangle ──────────────────────────────────────────────────────────
resetRectBtn.addEventListener('click', () => {
  if (!currentTabId) return;
  chrome.runtime.sendMessage({ type: 'RESET_RECT', tabId: currentTabId });
});

// ─── Capture toggle ───────────────────────────────────────────────────────────
captureToggleBtn.addEventListener('click', () => {
  if (!currentTabId) return;
  if (isCapturing) {
    chrome.runtime.sendMessage({ type: 'STOP_CAPTURE', tabId: currentTabId }, () => {
      isCapturing = false;
      updateCaptureUI();
    });
  } else {
    // Check if another tab is already capturing
    chrome.runtime.sendMessage({ type: 'GET_CAPTURING_TAB', excludeTabId: currentTabId }, resp => {
      if (resp?.tabId) {
        const title = resp.title || 'Another tab';
        captureElsewhereMsg.innerHTML =
          `⚠ Already capturing on another tab.<br><span class="tab-link" data-tabid="${resp.tabId}">${title.replace(/</g, '&lt;')}</span>`;
        captureElsewhereMsg.classList.remove('hidden');
        clearTimeout(captureElsewhereMsg._hideTimer);
        captureElsewhereMsg._hideTimer = setTimeout(() => captureElsewhereMsg.classList.add('hidden'), 5000);
        return;
      }
      // No conflict — start capture (debug banner is dismissed via content script on START_CAPTURE)
      captureElsewhereMsg.classList.add('hidden');
      chrome.runtime.sendMessage({ type: 'START_CAPTURE', tabId: currentTabId, sensitivity }, () => {
        isCapturing = true;
        updateCaptureUI();
      });
    });
  }
});

// Clicking a tab-link in the elsewhere message redirects to that tab
captureElsewhereMsg.addEventListener('click', e => {
  const link = e.target.closest('.tab-link');
  if (!link) return;
  const tabId = parseInt(link.dataset.tabid, 10);
  if (tabId) chrome.tabs.update(tabId, { active: true }, tab => {
    if (tab) chrome.windows.update(tab.windowId, { focused: true });
  });
});

function updateCaptureUI() {
  if (isCapturing) {
    captureToggleBtn.textContent = '■ Stop Capture';
    captureToggleBtn.className = 'btn btn-capture-stop';
    setStatus('capturing', 'Capturing...');
  } else {
    captureToggleBtn.textContent = '▶ Start Capture';
    captureToggleBtn.className = 'btn btn-capture-start';
    setStatus(frames.length > 0 ? 'ready' : 'idle', frames.length > 0 ? `${frames.length} frame${frames.length !== 1 ? 's' : ''} captured` : 'Ready');
  }
}

// ─── Frames grid ─────────────────────────────────────────────────────────────
function renderFrames() {
  // Clear existing thumbnails (keep emptyMsg)
  framesGrid.querySelectorAll('.frame-thumb').forEach(el => el.remove());

  if (frames.length === 0) {
    emptyMsg.classList.remove('hidden');
    clearAllBtn.classList.add('hidden');
    exportCard.classList.add('hidden');
  } else {
    emptyMsg.classList.add('hidden');
    clearAllBtn.classList.remove('hidden');
    exportCard.classList.remove('hidden');
  }

  frameCountEl.textContent = frames.length;

  frames.forEach((dataURL, i) => {
    const thumb = document.createElement('div');
    thumb.className = 'frame-thumb';
    thumb.dataset.index = i;

    const img = document.createElement('img');
    img.src = dataURL;
    img.alt = `Frame ${i + 1}`;
    thumb.appendChild(img);

    const num = document.createElement('div');
    num.className = 'frame-num';
    num.textContent = i + 1;
    thumb.appendChild(num);

    const del = document.createElement('button');
    del.className = 'frame-del';
    del.title = 'Delete frame';
    del.innerHTML = '✕';
    del.addEventListener('click', e => {
      e.stopPropagation();
      deleteFrame(i);
    });
    thumb.appendChild(del);

    thumb.addEventListener('click', () => openLightbox(i));

    framesGrid.appendChild(thumb);
  });

  if (!isCapturing) {
    setStatus(frames.length > 0 ? 'ready' : 'idle', frames.length > 0 ? `${frames.length} frame${frames.length !== 1 ? 's' : ''} captured` : 'Ready');
  }
}

function addFrame(dataURL) {
  frames.push(dataURL);
  renderFrames();
}

function deleteFrame(index) {
  if (!currentTabId) return;
  chrome.runtime.sendMessage({ type: 'DELETE_FRAME', tabId: currentTabId, index }, () => {
    frames.splice(index, 1);
    renderFrames();
  });
}

clearAllBtn.addEventListener('click', () => {
  if (!currentTabId || frames.length === 0) return;
  if (!confirm(`Delete all ${frames.length} captured frames?`)) return;
  chrome.runtime.sendMessage({ type: 'CLEAR_FRAMES', tabId: currentTabId }, () => {
    frames = [];
    renderFrames();
  });
});

// ─── Filename ─────────────────────────────────────────────────────────────────
function defaultFilename() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `capture_${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}

function initFilename() {
  filenameInput.placeholder = defaultFilename();
  filenameInput.value = '';
}

clearFilename.addEventListener('click', () => {
  filenameInput.value = '';
  filenameInput.placeholder = defaultFilename();
  filenameInput.focus();
});

initFilename();

// ─── Page size ────────────────────────────────────────────────────────────────
pageSizeBtns.addEventListener('click', e => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  pageSize = btn.dataset.size;
  pageSizeBtns.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b === btn));
  manualInputs.classList.toggle('hidden', pageSize !== 'manual');
});

// ─── Export PDF ───────────────────────────────────────────────────────────────
const PAGE_SIZES = {
  a4p:    [210,    297],
  a4l:    [297,    210],
  ppt:    [338.67, 190.5],
};

async function doExportPDF(frameList) {
  exportBtn.disabled = true;
  exportStatus.className = 'action-result hidden';
  try {
    let w, h;
    if (pageSize === 'manual') {
      w = parseFloat(manualW.value) || 210;
      h = parseFloat(manualH.value) || 297;
    } else {
      [w, h] = PAGE_SIZES[pageSize];
    }
    const { jsPDF } = window.jspdf;
    const orientation = w >= h ? 'landscape' : 'portrait';
    const pdf = new jsPDF({ orientation, unit: 'mm', format: [w, h] });
    for (let i = 0; i < frameList.length; i++) {
      if (i > 0) pdf.addPage([w, h], orientation);
      pdf.addImage(frameList[i], 'JPEG', 0, 0, w, h);
    }
    const filename = (filenameInput.value.trim() || defaultFilename()) + '.pdf';
    pdf.save(filename);
    chrome.runtime.sendMessage({ type: 'EXPORT_DONE', tabId: currentTabId });
    exportStatus.className = 'action-result success';
    exportStatus.textContent = `Exported ${frameList.length} frame${frameList.length !== 1 ? 's' : ''} as PDF`;
  } catch (err) {
    exportStatus.className = 'action-result failure';
    exportStatus.textContent = 'Export failed: ' + err.message;
  }
  exportBtn.disabled = false;
  setTimeout(() => { exportStatus.className = 'action-result hidden'; }, 4000);
}

// ─── Redundancy analysis ──────────────────────────────────────────────────────
function loadFrameImageData(dataUrl, targetW = 120) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const w = targetW;
      const h = Math.round(img.height * (targetW / img.width));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      resolve(ctx.getImageData(0, 0, w, h));
    };
    img.src = dataUrl;
  });
}

// Returns true if frame A's content pixels are mostly present in frame B
function isCoveredBy(dataA, dataB) {
  const n = dataA.data.length / 4;
  let sumLum = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    sumLum += 0.299 * dataA.data[o] + 0.587 * dataA.data[o + 1] + 0.114 * dataA.data[o + 2];
  }
  const meanLum = sumLum / n;
  let contentInA = 0, matchedInB = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const lumA = 0.299 * dataA.data[o] + 0.587 * dataA.data[o + 1] + 0.114 * dataA.data[o + 2];
    const lumB = 0.299 * dataB.data[o] + 0.587 * dataB.data[o + 1] + 0.114 * dataB.data[o + 2];
    if (Math.abs(lumA - meanLum) > 25) {
      contentInA++;
      if (Math.abs(lumA - lumB) < 35) matchedInB++;
    }
  }
  if (contentInA < 50) return false;
  return (matchedInB / contentInA) > 0.85;
}

// Returns array of { removed: frameIndex, coveredBy: frameIndex }
async function analyzeRedundancy(frameList) {
  const data = await Promise.all(frameList.map(url => loadFrameImageData(url)));
  const pairs = [];
  const removed = new Set();
  for (let i = 0; i < data.length - 1; i++) {
    if (removed.has(i)) continue;
    for (let j = i + 1; j < data.length; j++) {
      if (removed.has(j)) continue;
      if (isCoveredBy(data[i], data[j])) {
        pairs.push({ removed: i, coveredBy: j });
        removed.add(i);
        break;
      }
    }
  }
  return pairs;
}

function showRedundancyModal(pairs, frameList, onExport) {
  redundancyBody.innerHTML = '';
  const removedSet = new Set(pairs.map(p => p.removed));

  if (pairs.length === 0) {
    redundancyBody.innerHTML = '<div class="redundancy-empty">No redundant frames found — all frames appear unique.</div>';
    redundancyConfirm.textContent = 'Export All';
  } else {
    const summary = document.createElement('div');
    summary.className = 'redundancy-summary';
    summary.textContent = `${pairs.length} frame${pairs.length !== 1 ? 's' : ''} covered by a later frame`;
    redundancyBody.appendChild(summary);

    pairs.forEach(({ removed, coveredBy }) => {
      const row = document.createElement('div');
      row.className = 'redundancy-row';
      row.innerHTML = `
        <div class="redundancy-frame">
          <img src="${frameList[removed]}" />
          <div class="redundancy-frame-label">Frame ${removed + 1}</div>
          <div class="redundancy-tag">REMOVE</div>
        </div>
        <div class="redundancy-arrow">→</div>
        <div class="redundancy-frame">
          <img src="${frameList[coveredBy]}" />
          <div class="redundancy-frame-label">Frame ${coveredBy + 1}</div>
          <div class="redundancy-tag keep">KEEP</div>
        </div>`;
      redundancyBody.appendChild(row);
    });

    redundancyConfirm.textContent = `Export without ${pairs.length} redundant`;
  }

  redundancyConfirm.onclick = () => {
    redundancyModal.classList.add('hidden');
    onExport(frameList.filter((_, i) => !removedSet.has(i)));
  };
  redundancyExportAll.onclick = () => {
    redundancyModal.classList.add('hidden');
    onExport(frameList);
  };
  closeRedundancy.onclick = () => redundancyModal.classList.add('hidden');
  redundancyModal.classList.remove('hidden');
}

exportBtn.addEventListener('click', async () => {
  if (frames.length === 0) return;

  if (redundantToggle.checked) {
    exportBtn.disabled = true;
    redundancyBody.innerHTML = '<div class="redundancy-analyzing">Analyzing frames…</div>';
    redundancyModal.classList.remove('hidden');
    const pairs = await analyzeRedundancy(frames);
    exportBtn.disabled = false;
    showRedundancyModal(pairs, frames, doExportPDF);
  } else {
    doExportPDF(frames);
  }
});

// ─── Incoming messages from background / content ──────────────────────────────
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'FRAME_CAPTURED' && msg.tabId === currentTabId) {
    frames.push(msg.dataURL);
    renderFrames();
  }

  if (msg.type === 'VIDEO_ENDED' && msg.tabId === currentTabId) {
    if (isCapturing) {
      // Auto-stop capture when video ends
      chrome.runtime.sendMessage({ type: 'STOP_CAPTURE', tabId: currentTabId }, () => {
        isCapturing = false;
        updateCaptureUI();
        setStatus('ended', 'Video ended — review frames');
      });
    }
    maybePlayAlert();
  }
});

// ─── Tab switching ────────────────────────────────────────────────────────────
chrome.tabs.onActivated.addListener(({ tabId }) => {
  if (tabId !== currentTabId) {
    loadTabState(tabId);
  }
});

// ─── Load tab state ───────────────────────────────────────────────────────────
function loadTabState(tabId) {
  currentTabId = tabId;
  setStatus('idle', 'Loading...');
  captureToggleBtn.disabled = true;
  resetRectBtn.disabled = true;

  chrome.runtime.sendMessage({ type: 'INJECT_AND_INIT', tabId }, resp => {
    captureToggleBtn.disabled = false;
    resetRectBtn.disabled = false;

    // Notify background AFTER content script is confirmed alive so SHOW_OVERLAY
    // is sent to the correct (possibly freshly re-injected) content script.
    notifyPanelTab(tabId);

    if (!resp?.ok) {
      setStatus('idle', 'Cannot inject into this page');
      return;
    }

    isCapturing  = resp.isCapturing || false;
    soundEnabled = resp.soundEnabled ?? false;
    soundVolume  = resp.soundVolume  ?? 0.7;

    setSensitivityUI(resp.sensitivity);
    updateSoundUI();
    updateCaptureUI();

    // Load existing frames from background memory
    chrome.runtime.sendMessage({ type: 'GET_FRAMES', tabId }, r => {
      frames = (r?.frames) || [];
      renderFrames();
      if (!isCapturing) {
        setStatus(frames.length > 0 ? 'ready' : 'idle', frames.length > 0 ? `${frames.length} frame${frames.length !== 1 ? 's' : ''} captured` : 'Ready');
      }
    });
  });
}

// ─── Show/hide overlay as panel is folded/unfolded ───────────────────────────
document.addEventListener('visibilitychange', () => {
  if (!currentTabId) return;
  if (document.visibilityState === 'hidden') {
    chrome.tabs.sendMessage(currentTabId, { type: 'HIDE_OVERLAY' }).catch(() => {});
  } else {
    notifyPanelTab(currentTabId);
    chrome.runtime.sendMessage({ type: 'GET_CAPTURING_TAB', excludeTabId: currentTabId }, resp => {
      const hideBanner = !!resp?.tabId;
      chrome.tabs.sendMessage(currentTabId, { type: 'SHOW_OVERLAY', hideBanner }).catch(() => {});
    });
  }
});

// ─── Init on panel open ───────────────────────────────────────────────────────
chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TAB' }, resp => {
  if (resp?.tab?.id) {
    loadTabState(resp.tab.id);
  }
});
