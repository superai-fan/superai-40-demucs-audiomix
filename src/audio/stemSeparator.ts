import {
  type ChannelMap,
  type SeparationMode,
  type SeparationOptions,
  type SeparationResult,
  type StemBuffer,
  type StemId,
  STEM_ORDER,
  computeEffectiveGain,
} from '../types/audio';

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function makeLowPassCoeffs(cutoffHz: number, sampleRate: number, q = 0.7071): BiquadCoeffs {
  const clamped = Math.max(20, Math.min(sampleRate * 0.45, cutoffHz));
  const w0 = (2 * Math.PI * clamped) / sampleRate;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cosW0) / 2) / a0,
    b1: (1 - cosW0) / a0,
    b2: ((1 - cosW0) / 2) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makeHighPassCoeffs(cutoffHz: number, sampleRate: number, q = 0.7071): BiquadCoeffs {
  const clamped = Math.max(20, Math.min(sampleRate * 0.45, cutoffHz));
  const w0 = (2 * Math.PI * clamped) / sampleRate;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: ((1 + cosW0) / 2) / a0,
    b1: -(1 + cosW0) / a0,
    b2: ((1 + cosW0) / 2) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function runBiquad(input: Float32Array, c: BiquadCoeffs): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i += 1) {
    const x0 = input[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

export function computeWaveformPeaks(
  left: Float32Array,
  right: Float32Array,
  bins = 180
): number[] {
  const n = Math.min(left.length, right.length);
  if (n === 0) return new Array(bins).fill(0);
  const peaks: number[] = new Array(bins).fill(0);
  const step = Math.max(1, Math.floor(n / bins));

  for (let b = 0; b < bins; b += 1) {
    const start = Math.floor((b * n) / bins);
    const end = Math.min(n, start + step);
    let maxVal = 0;
    for (let i = start; i < end; i += 1) {
      const mag = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (mag > maxVal) maxVal = mag;
    }
    peaks[b] = Number(Math.min(1, maxVal).toFixed(4));
  }
  return peaks;
}

function computeStemStats(left: Float32Array, right: Float32Array): {
  energy: number;
  rmsDb: number;
  peakDb: number;
} {
  const n = Math.min(left.length, right.length);
  if (n === 0) return { energy: 0, rmsDb: -96, peakDb: -96 };
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    const l = left[i];
    const r = right[i];
    sumSq += 0.5 * (l * l + r * r);
    const p = Math.max(Math.abs(l), Math.abs(r));
    if (p > peak) peak = p;
  }
  const rms = Math.sqrt(sumSq / n);
  const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : -96;
  const peakDb = peak > 1e-6 ? 20 * Math.log10(peak) : -96;
  return {
    energy: sumSq,
    rmsDb: Number(rmsDb.toFixed(1)),
    peakDb: Number(peakDb.toFixed(1)),
  };
}

/**
 * Pure TypeScript complementary 4-stem & 2-stem offline audio separation engine.
 *
 * Signal decomposition (guarantees vocals + drums + bass + other === original):
 * 1. Low-pass crossover (< bassCutoffHz, default 220Hz) separates sub/bass region.
 * 2. Fast-vs-slow transient envelope detector extracts percussive kick & snare/hi-hat transients into Drums.
 * 3. Mid/Side decomposition + vocal bandpass (260Hz-3800Hz) + center dominance soft mask extracts Vocals.
 * 4. Exact stereo residual forms Other (Accompaniment).
 */
export function separateAudioStems(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  options: SeparationOptions
): SeparationResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const n = Math.min(left.length, right.length);

  // 1. Complementary low/high crossover for Bass & Kick separation
  const lpBass = makeLowPassCoeffs(options.bassCutoffHz, sampleRate, 0.7071);
  const lowL = runBiquad(runBiquad(left, lpBass), lpBass);
  const lowR = runBiquad(runBiquad(right, lpBass), lpBass);

  const highL = new Float32Array(n);
  const highR = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    highL[i] = left[i] - lowL[i];
    highR[i] = right[i] - lowR[i];
  }

  // 2. Percussive transient detector on Mid signal (fast 2ms vs slow 45ms envelope)
  const fastAlpha = Math.exp(-1 / (sampleRate * 0.002));
  const slowAlpha = Math.exp(-1 / (sampleRate * 0.045));
  const maskSmoothAlpha = Math.exp(-1 / (sampleRate * 0.008));

  const bassL = new Float32Array(n);
  const bassR = new Float32Array(n);
  const drumsL = new Float32Array(n);
  const drumsR = new Float32Array(n);
  const remHighL = new Float32Array(n);
  const remHighR = new Float32Array(n);

  let fastLowEnv = 0;
  let slowLowEnv = 0;
  let fastHighEnv = 0;
  let slowHighEnv = 0;
  let kickMaskSmooth = 0;
  let snareMaskSmooth = 0;

  const sens = Math.max(0.2, Math.min(1.0, options.drumSensitivity));
  const threshold = 1.48 - sens * 0.42;

  for (let i = 0; i < n; i += 1) {
    const lowMidAbs = Math.abs(0.5 * (lowL[i] + lowR[i]));
    const highMidAbs = Math.abs(0.5 * (highL[i] + highR[i]));

    fastLowEnv = fastAlpha * fastLowEnv + (1 - fastAlpha) * lowMidAbs;
    slowLowEnv = slowAlpha * slowLowEnv + (1 - slowAlpha) * lowMidAbs;

    fastHighEnv = fastAlpha * fastHighEnv + (1 - fastAlpha) * highMidAbs;
    slowHighEnv = slowAlpha * slowHighEnv + (1 - slowAlpha) * highMidAbs;

    const lowRatio = fastLowEnv / (slowLowEnv + 1e-5);
    const highRatio = fastHighEnv / (slowHighEnv + 1e-5);

    const rawKickMask = Math.max(0, Math.min(0.88, (lowRatio - threshold) * 1.15));
    const rawSnareMask = Math.max(0, Math.min(0.92, (highRatio - threshold) * 1.25));

    kickMaskSmooth = maskSmoothAlpha * kickMaskSmooth + (1 - maskSmoothAlpha) * rawKickMask;
    snareMaskSmooth = maskSmoothAlpha * snareMaskSmooth + (1 - maskSmoothAlpha) * rawSnareMask;

    const kL = lowL[i] * kickMaskSmooth;
    const kR = lowR[i] * kickMaskSmooth;
    bassL[i] = lowL[i] - kL;
    bassR[i] = lowR[i] - kR;

    const dHiL = highL[i] * snareMaskSmooth;
    const dHiR = highR[i] * snareMaskSmooth;
    drumsL[i] = kL + dHiL;
    drumsR[i] = kR + dHiR;

    remHighL[i] = highL[i] - dHiL;
    remHighR[i] = highR[i] - dHiR;
  }

  // 3. Mid/Side decomposition + Vocal Bandpass (260Hz - 3800Hz) + Center Dominance Soft Mask
  const remMid = new Float32Array(n);
  const remSide = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    remMid[i] = 0.5 * (remHighL[i] + remHighR[i]);
    remSide[i] = 0.5 * (remHighL[i] - remHighR[i]);
  }

  const hpVocal = makeHighPassCoeffs(260, sampleRate, 0.7071);
  const lpVocal = makeLowPassCoeffs(3800, sampleRate, 0.7071);
  const vocalBandMid = runBiquad(runBiquad(remMid, hpVocal), lpVocal);

  const vocalsL = new Float32Array(n);
  const vocalsR = new Float32Array(n);
  const otherL = new Float32Array(n);
  const otherR = new Float32Array(n);

  const centerAlpha = Math.exp(-1 / (sampleRate * 0.012));
  let midEnv = 0;
  let sideEnv = 0;
  const vStrength = Math.max(0.3, Math.min(1.0, options.vocalStrength));

  for (let i = 0; i < n; i += 1) {
    midEnv = centerAlpha * midEnv + (1 - centerAlpha) * Math.abs(vocalBandMid[i]);
    sideEnv = centerAlpha * sideEnv + (1 - centerAlpha) * Math.abs(remSide[i]);

    // Soft center dominance ratio suppresses wide stereo pads in vocal stem
    const centerRatio = midEnv / (midEnv + sideEnv * 1.35 + 1e-5);
    const vocalMask = Math.min(1, centerRatio * vStrength * 1.15);

    const vSample = vocalBandMid[i] * vocalMask;
    vocalsL[i] = vSample;
    vocalsR[i] = vSample;

    // Exact residual for Other (Accompaniment)
    otherL[i] = remHighL[i] - vSample;
    otherR[i] = remHighR[i] - vSample;
  }

  // In 2-stem mode, fold bass + drums + other into the accompaniment ("other") lane
  let finalDrumsL = drumsL;
  let finalDrumsR = drumsR;
  let finalBassL = bassL;
  let finalBassR = bassR;
  let finalOtherL = otherL;
  let finalOtherR = otherR;

  if (options.mode === '2-stem') {
    const accompL = new Float32Array(n);
    const accompR = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      accompL[i] = left[i] - vocalsL[i];
      accompR[i] = right[i] - vocalsR[i];
    }
    finalOtherL = accompL;
    finalOtherR = accompR;
    finalDrumsL = new Float32Array(n);
    finalDrumsR = new Float32Array(n);
    finalBassL = new Float32Array(n);
    finalBassR = new Float32Array(n);
  }

  // Compute reconstruction RMSE to verify energy conservation
  let errSq = 0;
  for (let i = 0; i < n; i += 1) {
    const recL = vocalsL[i] + finalDrumsL[i] + finalBassL[i] + finalOtherL[i];
    const recR = vocalsR[i] + finalDrumsR[i] + finalBassR[i] + finalOtherR[i];
    const dL = left[i] - recL;
    const dR = right[i] - recR;
    errSq += 0.5 * (dL * dL + dR * dR);
  }
  const reconstructionRmse = n > 0 ? Math.sqrt(errSq / n) : 0;

  const rawBuffers: Record<StemId, { left: Float32Array; right: Float32Array; label: string; description: string }> = {
    vocals: {
      left: vocalsL,
      right: vocalsR,
      label: '人声',
      description: '中置声道人声频段提取',
    },
    drums: {
      left: finalDrumsL,
      right: finalDrumsR,
      label: '鼓点',
      description: '瞬态打击乐与节奏律动',
    },
    bass: {
      left: finalBassL,
      right: finalBassR,
      label: '贝斯',
      description: `< ${options.bassCutoffHz}Hz 低频贝斯线条`,
    },
    other: {
      left: finalOtherL,
      right: finalOtherR,
      label: options.mode === '2-stem' ? '纯伴奏' : '其他伴奏',
      description:
        options.mode === '2-stem'
          ? '完整去除人声后的立体声伴奏'
          : '立体声和弦、吉他与环境余韵',
    },
  };

  const statMap = {
    vocals: computeStemStats(rawBuffers.vocals.left, rawBuffers.vocals.right),
    drums: computeStemStats(rawBuffers.drums.left, rawBuffers.drums.right),
    bass: computeStemStats(rawBuffers.bass.left, rawBuffers.bass.right),
    other: computeStemStats(rawBuffers.other.left, rawBuffers.other.right),
  };

  const totalEnergy =
    statMap.vocals.energy +
    statMap.drums.energy +
    statMap.bass.energy +
    statMap.other.energy;

  const stems = {} as Record<StemId, StemBuffer>;
  for (const id of STEM_ORDER) {
    const raw = rawBuffers[id];
    const st = statMap[id];
    const share = totalEnergy > 1e-12 ? (st.energy / totalEnergy) * 100 : 0;
    stems[id] = {
      id,
      label: raw.label,
      description: raw.description,
      left: raw.left,
      right: raw.right,
      peaks: computeWaveformPeaks(raw.left, raw.right, 180),
      rmsDb: st.rmsDb,
      peakDb: st.peakDb,
      energyShare: Number(share.toFixed(1)),
    };
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    mode: options.mode,
    sampleRate,
    duration: n / sampleRate,
    stems,
    reconstructionRmse,
    elapsedMs: Math.max(1, Math.round(t1 - t0)),
  };
}

/**
 * Renders an exact offline stereo mixdown according to per-stem volume, mute, solo, pan & master volume.
 */
export function renderMixdownBuffers(
  stems: Record<StemId, StemBuffer>,
  channels: ChannelMap,
  masterVolume: number,
  mode: SeparationMode
): { left: Float32Array; right: Float32Array } {
  const length = stems.vocals.left.length;
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);

  for (const id of STEM_ORDER) {
    const gain = computeEffectiveGain(id, channels, mode) * masterVolume;
    if (gain <= 0) continue;

    const pan = Math.max(-1, Math.min(1, channels[id].pan));
    // Equal-power stereo panning
    const angle = ((pan + 1) * Math.PI) / 4;
    const gainL = gain * Math.cos(angle) * Math.SQRT2;
    const gainR = gain * Math.sin(angle) * Math.SQRT2;

    const sL = stems[id].left;
    const sR = stems[id].right;
    for (let i = 0; i < length; i += 1) {
      outL[i] += sL[i] * gainL;
      outR[i] += sR[i] * gainR;
    }
  }

  // Soft peak limiter to prevent harsh clipping when multiple stems are boosted
  let peak = 0;
  for (let i = 0; i < length; i += 1) {
    const a = Math.max(Math.abs(outL[i]), Math.abs(outR[i]));
    if (a > peak) peak = a;
  }
  if (peak > 0.98) {
    const norm = 0.98 / peak;
    for (let i = 0; i < length; i += 1) {
      outL[i] *= norm;
      outR[i] *= norm;
    }
  }

  return { left: outL, right: outR };
}
