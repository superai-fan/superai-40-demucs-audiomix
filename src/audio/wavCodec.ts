import type { LoadedAudioTrack } from '../types/audio';

function clampSample(sample: number): number {
  if (sample > 1) return 1;
  if (sample < -1) return -1;
  return sample;
}

/**
 * Encode stereo Float32Array channels into a standard 16-bit PCM WAV byte array.
 */
export function encodeStereoWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Uint8Array {
  const frameCount = Math.min(left.length, right.length);
  const numChannels = 2;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk length
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i += 1) {
    const l = clampSample(left[i]);
    const r = clampSample(right[i]);
    view.setInt16(offset, l < 0 ? Math.round(l * 32768) : Math.round(l * 32767), true);
    view.setInt16(offset + 2, r < 0 ? Math.round(r * 32768) : Math.round(r * 32767), true);
    offset += 4;
  }

  return new Uint8Array(buffer);
}

export function createWavBlob(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Blob {
  const bytes = encodeStereoWav(left, right, sampleRate);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}

export function decodeWavPcm(arrayBuffer: ArrayBuffer): {
  sampleRate: number;
  channels: number;
  left: Float32Array;
  right: Float32Array;
} {
  const view = new DataView(arrayBuffer);
  if (arrayBuffer.byteLength < 44) {
    throw new Error('音频文件过短，无法解析');
  }

  const readFourCC = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );

  if (readFourCC(0) !== 'RIFF' || readFourCC(8) !== 'WAVE') {
    throw new Error('非标准 WAV 音频格式');
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 2;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= arrayBuffer.byteLength) {
    const chunkId = readFourCC(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(chunkDataStart, true);
      numChannels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, arrayBuffer.byteLength - chunkDataStart);
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) {
    throw new Error('音频文件中未找到有效波形数据');
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error('暂不支持压缩编码的 WAV 文件，请使用标准 PCM 格式');
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = bytesPerSample * numChannels;
  const frameCount = Math.floor(dataSize / frameSize);
  const left = new Float32Array(frameCount);
  const right = new Float32Array(frameCount);

  const readSample = (bytePos: number): number => {
    if (audioFormat === 3 && bitsPerSample === 32) {
      return view.getFloat32(bytePos, true);
    }
    if (bitsPerSample === 16) {
      return view.getInt16(bytePos, true) / 32768;
    }
    if (bitsPerSample === 8) {
      return (view.getUint8(bytePos) - 128) / 128;
    }
    if (bitsPerSample === 24) {
      const b0 = view.getUint8(bytePos);
      const b1 = view.getUint8(bytePos + 1);
      const b2 = view.getUint8(bytePos + 2);
      let val = (b2 << 16) | (b1 << 8) | b0;
      if (val & 0x800000) val |= ~0xffffff;
      return val / 8388608;
    }
    if (bitsPerSample === 32) {
      return view.getInt32(bytePos, true) / 2147483648;
    }
    throw new Error(`不支持的位深度：${bitsPerSample}-bit`);
  };

  for (let i = 0; i < frameCount; i += 1) {
    const framePos = dataOffset + i * frameSize;
    const ch0 = readSample(framePos);
    const ch1 = numChannels > 1 ? readSample(framePos + bytesPerSample) : ch0;
    left[i] = ch0;
    right[i] = ch1;
  }

  return { sampleRate, channels: numChannels, left, right };
}

export async function decodeAudioFile(file: File): Promise<LoadedAudioTrack> {
  const arrayBuffer = await file.arrayBuffer();

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      : undefined;

  if (AudioCtx) {
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      const left = new Float32Array(decoded.getChannelData(0));
      const right =
        decoded.numberOfChannels > 1
          ? new Float32Array(decoded.getChannelData(1))
          : new Float32Array(left);
      return {
        name: file.name,
        sampleRate: decoded.sampleRate,
        duration: decoded.duration,
        channels: decoded.numberOfChannels,
        left,
        right,
        source: 'upload',
      };
    } catch {
      // Fall back to direct PCM WAV parser when browser decoder fails or in test env
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  const pcm = decodeWavPcm(arrayBuffer);
  return {
    name: file.name,
    sampleRate: pcm.sampleRate,
    duration: pcm.left.length / pcm.sampleRate,
    channels: pcm.channels,
    left: pcm.left,
    right: pcm.right,
    source: 'upload',
  };
}
