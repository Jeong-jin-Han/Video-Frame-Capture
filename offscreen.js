// Plays beep.wav via HTMLAudioElement.
// Volume is written to chrome.storage.local before this document is created.
chrome.storage.local.get('_alertVolume', (result) => {
  const vol = Math.min(1, Math.max(0, result._alertVolume ?? 0.7));
  const audio = new Audio(chrome.runtime.getURL('beep.wav'));
  audio.volume = vol;
  audio.play().catch(() => {});
});
