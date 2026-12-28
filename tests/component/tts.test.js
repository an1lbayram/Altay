import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// jsdom has no Web Speech API, so this is a stand-in for the browser's speech engine. It
// proves the audio guide's own logic, not how a real voice sounds.
class FakeSynth extends EventTarget {
  voices = [];
  speaking = false;
  pending = false;
  spoken = [];
  getVoices = vi.fn(() => this.voices);
  speak = vi.fn((u) => {
    if (!u.text) return; // The empty iOS unlock utterance ends immediately
    this.spoken.push(u);
    this.speaking = true;
  });
  // Real browsers report a cancel() as an error event, after cancel() has returned.
  cancel = vi.fn(() => {
    const cancelled = this.spoken.at(-1);
    this.speaking = false;
    this.pending = false;
    setTimeout(() => cancelled?.onerror?.({ error: 'interrupted' }), 0);
  });
  loadVoices(voices) {
    this.voices = voices;
    this.dispatchEvent(new Event('voiceschanged'));
  }
}

const TR = { name: 'Yelda', lang: 'tr-TR' };
const EN = { name: 'Samantha', lang: 'en-US' };

let synth;
let tts;

beforeEach(async () => {
  vi.useFakeTimers();
  synth = new FakeSynth();
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules(); // tts.js reads window.speechSynthesis once, at import
  tts = await import('../../src/js/components/tts.js');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Turkish voice selection', () => {
  it('starts loading the voices at startup, before any click', () => {
    expect(synth.getVoices).toHaveBeenCalled();
  });

  it('speaks immediately with the Turkish voice when the voices are ready', () => {
    synth.voices = [EN, TR];
    expect(tts.speakText('Efes')).toBe(true);
    expect(synth.spoken).toHaveLength(1);
    expect(synth.spoken[0].voice).toBe(TR);
    expect(synth.spoken[0].lang).toBe('tr-TR');
  });

  it('waits on the first click when the voices are still loading, then uses the Turkish one', () => {
    expect(tts.speakText('Efes')).toBe(true);
    expect(synth.spoken).toHaveLength(0);
    expect(tts.isAudioGuidePlaying()).toBe(true);

    synth.loadVoices([EN, TR]);
    vi.runAllTimers();

    expect(synth.spoken).toHaveLength(1);
    expect(synth.spoken[0].voice).toBe(TR);
  });

  it('unlocks speech inside the click while it waits, for iOS Safari', () => {
    tts.speakText('Efes');
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(synth.speak.mock.calls[0][0].text).toBe('');
  });

  it('still reads, in lang tr-TR, when the voices never arrive', () => {
    const onNoTurkishVoice = vi.fn();
    tts.speakText('Efes', undefined, onNoTurkishVoice);
    vi.runAllTimers();
    expect(synth.spoken).toHaveLength(1);
    expect(synth.spoken[0].voice).toBeUndefined();
    expect(synth.spoken[0].lang).toBe('tr-TR');
    expect(onNoTurkishVoice).not.toHaveBeenCalled();
  });

  it('works without voiceschanged support by re-reading the list after the wait', () => {
    synth.addEventListener = undefined;
    synth.removeEventListener = undefined;
    tts.speakText('Efes');
    synth.voices = [TR];
    vi.runAllTimers();
    expect(synth.spoken[0].voice).toBe(TR);
  });

  it('reports a device that has voices but no Turkish one, and still reads', () => {
    synth.voices = [EN];
    const onNoTurkishVoice = vi.fn();
    tts.speakText('Efes', undefined, onNoTurkishVoice);
    expect(onNoTurkishVoice).toHaveBeenCalledTimes(1);
    expect(synth.spoken).toHaveLength(1);
  });

  it.each(['tr', 'tr-TR', 'tr_TR', 'TR-tr'])('accepts %s as Turkish', (lang) => {
    expect(tts.findTurkishVoice([EN, { lang }])).toEqual({ lang });
  });

  it.each(['en-x-tr', 'trv-TW', 'de-DE'])('does not accept %s as Turkish', (lang) => {
    expect(tts.findTurkishVoice([{ lang }])).toBeNull();
  });
});

describe('stopping', () => {
  it('never speaks if stopped while the voices are loading (modal closed or Durdur)', () => {
    const onEnd = vi.fn();
    tts.speakText('Efes', onEnd);
    tts.stopSpeech();
    synth.loadVoices([TR]);
    vi.runAllTimers();
    expect(synth.spoken).toHaveLength(0);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(tts.isAudioGuidePlaying()).toBe(false);
  });

  it('reads only the latest text when pressed again while the voices are loading', () => {
    tts.speakText('Efes');
    tts.speakText('Troya');
    synth.loadVoices([TR]);
    vi.runAllTimers();
    expect(synth.spoken.map((u) => u.text)).toEqual(['Troya']);
  });

  it('cancels speech that is queued but has not started', () => {
    synth.voices = [TR];
    tts.speakText('Efes');
    synth.speaking = false;
    synth.pending = true;
    tts.stopSpeech();
    expect(synth.cancel).toHaveBeenCalledTimes(1);
  });

  it('does not log a cancel as an error or let it end the next reading', () => {
    synth.voices = [TR];
    const firstEnd = vi.fn();
    const secondEnd = vi.fn();
    tts.speakText('Efes', firstEnd);
    tts.speakText('Troya', secondEnd);
    vi.runAllTimers(); // the late "interrupted" event of the first reading
    expect(console.error).not.toHaveBeenCalled();
    expect(firstEnd).toHaveBeenCalledTimes(1);
    expect(secondEnd).not.toHaveBeenCalled();
    expect(tts.isAudioGuidePlaying()).toBe(true);
  });
});

describe('ending', () => {
  it('runs onEnd once when the reading finishes', () => {
    synth.voices = [TR];
    const onEnd = vi.fn();
    tts.speakText('Efes', onEnd);
    synth.spoken[0].onend();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(tts.isAudioGuidePlaying()).toBe(false);
  });

  it('logs a real failure and runs onEnd', () => {
    synth.voices = [TR];
    const onEnd = vi.fn();
    tts.speakText('Efes', onEnd);
    synth.spoken[0].onerror({ error: 'synthesis-failed' });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for empty text', () => {
    synth.voices = [TR];
    expect(tts.speakText('   ')).toBe(false);
    expect(tts.isAudioGuidePlaying()).toBe(false);
  });
});
