import type { LoadedAudioTrack } from '../types/audio';

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Deterministic pseudo-random generator for clean snare / hi-hat synthesis.
 */
function createNoiseGen(seed = 2026040): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
}

/**
 * Synthesizes a rich 4-part stereo musical track (Vocals + Drums + Bass + Stereo Chords)
 * purely in TypeScript for immediate real-time stem separation & mixing.
 */
export function synthesizeSampleSong(
  sampleRate = 44100,
  durationSec = 10
): LoadedAudioTrack {
  const totalSamples = Math.floor(sampleRate * durationSec);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const bpm = 120;
  const beatDur = 60 / bpm; // 0.5s
  const barDur = beatDur * 4; // 2.0s

  // 5-bar progression: C -> Am -> F -> G -> C
  const bassNotes = [36, 33, 29, 31, 36]; // C2, A1, F1, G1, C2 (65Hz - 130Hz)
  const chordMidis = [
    [60, 64, 67, 71], // Cmaj7
    [57, 60, 64, 67], // Am7
    [53, 57, 60, 64], // Fmaj7
    [55, 59, 62, 67], // G6
    [60, 64, 67, 72], // C
  ];

  // Expressive vocal-range melody (16th-note phrasing across 10s, centered L=R)
  const melodySteps: Array<{ start: number; len: number; midi: number }> = [
    { start: 0.0, len: 0.75, midi: 72 },
    { start: 0.75, len: 0.5, midi: 74 },
    { start: 1.25, len: 0.7, midi: 76 },
    { start: 2.0, len: 0.75, midi: 79 },
    { start: 2.75, len: 0.5, midi: 76 },
    { start: 3.25, len: 0.7, midi: 72 },
    { start: 4.0, len: 0.75, midi: 74 },
    { start: 4.75, len: 0.5, midi: 76 },
    { start: 5.25, len: 0.7, midi: 77 },
    { start: 6.0, len: 0.75, midi: 79 },
    { start: 6.75, len: 0.5, midi: 77 },
    { start: 7.25, len: 0.7, midi: 74 },
    { start: 8.0, len: 0.75, midi: 76 },
    { start: 8.75, len: 1.15, midi: 72 },
  ];

  const rand = createNoiseGen(4040);
  let snareFilter = 0;

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate;
    const barIndex = Math.min(bassNotes.length - 1, Math.floor(t / barDur));
    const barTime = t - barIndex * barDur;
    const beatIndex = Math.floor(t / beatDur);
    const beatTime = t - beatIndex * beatDur;
    const eighthTime = t - Math.floor(t / (beatDur * 0.5)) * (beatDur * 0.5);

    // 1. Bass (< 200Hz): warm fundamental + gentle 2nd harmonic
    const bassFreq = midiToFreq(bassNotes[barIndex]);
    const bassEnv =
      Math.min(1, barTime / 0.025) * Math.exp(-barTime * 0.65);
    const bassSample =
      0.32 *
      bassEnv *
      (0.8 * Math.sin(2 * Math.PI * bassFreq * t) +
        0.2 * Math.sin(2 * Math.PI * bassFreq * 2 * t));

    // 2. Drums (percussive transients): kick on beats 1 & 3, snare on 2 & 4, hi-hat on 8ths
    let drumSample = 0;
    const beatInBar = beatIndex % 4;
    if (beatInBar === 0 || beatInBar === 2) {
      if (beatTime < 0.16) {
        const kickPhase =
          2 * Math.PI * (48 * beatTime + (95 / 22) * (1 - Math.exp(-22 * beatTime)));
        const kickEnv = Math.exp(-beatTime * 22);
        drumSample += 0.42 * kickEnv * Math.sin(kickPhase);
      }
    } else {
      if (beatTime < 0.14) {
        const rawNoise = rand();
        snareFilter = 0.65 * snareFilter + 0.35 * rawNoise;
        const hpNoise = rawNoise - snareFilter;
        const snareEnv = Math.exp(-beatTime * 28);
        const snareBody = Math.sin(2 * Math.PI * 195 * beatTime) * Math.exp(-beatTime * 35);
        drumSample += 0.32 * snareEnv * (0.75 * hpNoise + 0.25 * snareBody);
      }
    }
    if (eighthTime < 0.045) {
      const hatNoise = rand();
      drumSample += 0.08 * Math.exp(-eighthTime * 85) * hatNoise;
    }

    // 3. Vocals (strictly centered L=R, 300Hz-3000Hz formant-like harmonic melody)
    let vocalSample = 0;
    for (let m = 0; m < melodySteps.length; m += 1) {
      const note = melodySteps[m];
      if (t >= note.start && t < note.start + note.len) {
        const nt = t - note.start;
        const env =
          Math.min(1, nt / 0.04) *
          Math.min(1, (note.len - nt) / 0.08) *
          (0.88 + 0.12 * Math.sin(2 * Math.PI * 5.2 * nt));
        const baseFreq = midiToFreq(note.midi);
        const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * nt);
        const f = baseFreq * vib;
        const harmonic =
          0.55 * Math.sin(2 * Math.PI * f * nt) +
          0.28 * Math.sin(2 * Math.PI * f * 2 * nt + 0.3) +
          0.14 * Math.sin(2 * Math.PI * f * 3 * nt + 0.7) +
          0.06 * Math.sin(2 * Math.PI * f * 4 * nt);
        vocalSample = 0.3 * env * harmonic;
        break;
      }
    }

    // 4. Other / Stereo Accompaniment (wide stereo chords with distinct L/R voicings)
    const chord = chordMidis[barIndex];
    const padEnv = Math.min(1, barTime / 0.08) * Math.exp(-barTime * 0.42);
    let chordL = 0;
    let chordR = 0;
    for (let c = 0; c < chord.length; c += 1) {
      const f = midiToFreq(chord[c]);
      const sigL = Math.sin(2 * Math.PI * (f * 0.9985) * t + c * 0.8);
      const sigR = Math.sin(2 * Math.PI * (f * 1.0015) * t + c * 1.9 + 1.1);
      // Pan lower chord tones slightly left, upper chord tones slightly right for stereo width
      const weightL = c % 2 === 0 ? 0.85 : 0.25;
      const weightR = c % 2 === 0 ? 0.25 : 0.85;
      chordL += weightL * sigL;
      chordR += weightR * sigR;
    }
    chordL *= 0.11 * padEnv;
    chordR *= 0.11 * padEnv;

    // Gentle fade-out at end of track
    const tailFade =
      t > durationSec - 0.15 ? Math.max(0, (durationSec - t) / 0.15) : 1;

    left[i] = (bassSample + drumSample + vocalSample + chordL) * tailFade;
    right[i] = (bassSample + drumSample + vocalSample + chordR) * tailFade;
  }

  // Peak normalize to -1.5 dBFS (~0.84)
  let maxAbs = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const aL = Math.abs(left[i]);
    const aR = Math.abs(right[i]);
    if (aL > maxAbs) maxAbs = aL;
    if (aR > maxAbs) maxAbs = aR;
  }
  if (maxAbs > 0.0001) {
    const scale = 0.84 / maxAbs;
    for (let i = 0; i < totalSamples; i += 1) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }

  return {
    name: '晨光律动 · 示例多轨乐曲.wav',
    sampleRate,
    duration: totalSamples / sampleRate,
    channels: 2,
    left,
    right,
    source: 'sample',
  };
}
