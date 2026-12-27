/**
 * Text-to-Speech (TTS) Audio Guide Component
 */

// How long the first click waits for a voice list that is still loading. Past this we speak
// anyway with lang="tr-TR": some browsers never report their voices but still honour the lang.
const VOICE_WAIT_MS = 1500;

const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;

// The reading in progress, including the time spent waiting for voices. Speech events that
// belong to any other session are stale (we cancelled it) and are ignored.
let session = null;

// Browsers load voices lazily and the first getVoices() call may return []. Asking once at
// startup starts that load, so the list is normally ready before anyone presses "Dinle".
synth?.getVoices();

/** Matches "tr", "tr-TR" and Android's "tr_TR", but not other codes that merely contain "tr". */
export function findTurkishVoice(voices) {
  return voices.find((v) => /^tr([-_]|$)/i.test(v.lang)) || null;
}

function cancelQueued() {
  // `pending` covers speech that is queued but has not started yet.
  if (synth.speaking || synth.pending) synth.cancel();
}

function finish(target) {
  if (session !== target) return;
  session = null;
  target.stopWaiting?.();
  target.onEnd?.();
}

function speakNow(target, text, voices, onNoTurkishVoice) {
  cancelQueued(); // e.g. the unlock utterance below, if the browser is still holding it

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'tr-TR';
  utterance.rate = 0.95; // Slightly natural reading pace
  utterance.pitch = 1.0;

  const voice = findTurkishVoice(voices);
  if (voice) {
    utterance.voice = voice;
  } else if (voices.length > 0) {
    // The list is known and has no Turkish: the default voice will read it with a foreign accent.
    onNoTurkishVoice?.();
  }

  utterance.onend = () => finish(target);
  utterance.onerror = (e) => {
    // "interrupted"/"canceled" is how browsers report a cancel(), not a failure.
    if (session === target && e.error !== 'interrupted' && e.error !== 'canceled') {
      console.error('TTS error:', e.error);
    }
    finish(target);
  };

  target.utterance = utterance; // Keeps a reference so it is not garbage collected mid-speech
  synth.speak(utterance);
}

/**
 * Reads `text` in Turkish. Returns false if nothing will be read.
 * `onEnd` runs exactly once, when the reading ends, fails or is stopped.
 * `onNoTurkishVoice` runs if the device has voices but none of them is Turkish.
 */
export function speakText(text, onEnd, onNoTurkishVoice) {
  if (!synth) {
    console.warn('Speech synthesis not supported on this browser');
    return false;
  }

  stopSpeech();

  if (!text || !text.trim()) return false;

  const target = { onEnd };
  session = target;

  const voices = synth.getVoices();
  if (voices.length > 0) {
    speakNow(target, text, voices, onNoTurkishVoice);
    return true;
  }

  // iOS Safari only allows speech that starts inside a tap. Speaking an empty utterance now
  // unlocks it, so the real one is still allowed once the voices arrive.
  synth.speak(new SpeechSynthesisUtterance(''));

  const onReady = () => {
    const loaded = synth.getVoices();
    if (loaded.length === 0) return;
    target.stopWaiting();
    speakNow(target, text, loaded, onNoTurkishVoice);
  };
  const timer = setTimeout(() => {
    target.stopWaiting();
    speakNow(target, text, synth.getVoices(), onNoTurkishVoice);
  }, VOICE_WAIT_MS);
  target.stopWaiting = () => {
    clearTimeout(timer);
    synth.removeEventListener?.('voiceschanged', onReady);
    target.stopWaiting = null;
  };
  // Optional call: older Safari versions have no events here and rely on the timer alone.
  synth.addEventListener?.('voiceschanged', onReady);
  return true;
}

export function stopSpeech() {
  if (synth) cancelQueued();
  if (session) finish(session);
}

export function isAudioGuidePlaying() {
  return session !== null;
}
