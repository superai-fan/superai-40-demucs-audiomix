import { describe, expect, it } from 'vitest';
import { synthesizeSampleSong } from '../audio/sampleTrack';
import { renderMixdownBuffers, separateAudioStems } from '../audio/stemSeparator';
import { decodeWavPcm, encodeStereoWav } from '../audio/wavCodec';
import {
  DEFAULT_SEPARATION_OPTIONS,
  createDefaultChannels,
  getPresetChannels,
} from '../types/audio';

describe('Pure TS 4-Stem Audio Separation & WAV Codec', () => {
  it('synthesizes sample track and separates 4 stems with exact waveform reconstruction', () => {
    const sample = synthesizeSampleSong(22050, 3);
    expect(sample.left.length).toBe(66150);
    expect(sample.right.length).toBe(66150);

    const result = separateAudioStems(
      sample.left,
      sample.right,
      sample.sampleRate,
      DEFAULT_SEPARATION_OPTIONS
    );

    expect(result.mode).toBe('4-stem');
    expect(result.reconstructionRmse).toBeLessThan(1e-5);

    // Every stem should contain non-trivial musical energy
    expect(result.stems.vocals.energyShare).toBeGreaterThan(2);
    expect(result.stems.drums.energyShare).toBeGreaterThan(2);
    expect(result.stems.bass.energyShare).toBeGreaterThan(2);
    expect(result.stems.other.energyShare).toBeGreaterThan(2);

    const totalShare =
      result.stems.vocals.energyShare +
      result.stems.drums.energyShare +
      result.stems.bass.energyShare +
      result.stems.other.energyShare;
    expect(totalShare).toBeGreaterThan(99.5);
    expect(totalShare).toBeLessThan(100.5);
  });

  it('supports 2-stem vocals/accompaniment mode with exact reconstruction', () => {
    const sample = synthesizeSampleSong(22050, 2);
    const result = separateAudioStems(sample.left, sample.right, sample.sampleRate, {
      ...DEFAULT_SEPARATION_OPTIONS,
      mode: '2-stem',
    });

    expect(result.mode).toBe('2-stem');
    expect(result.stems.other.label).toBe('纯伴奏');
    expect(result.stems.drums.energyShare).toBe(0);
    expect(result.stems.bass.energyShare).toBe(0);
    expect(result.reconstructionRmse).toBeLessThan(1e-5);
  });

  it('round-trips stereo WAV encoding and decoding and renders karaoke mixdown', () => {
    const sample = synthesizeSampleSong(16000, 1);
    const result = separateAudioStems(
      sample.left,
      sample.right,
      sample.sampleRate,
      DEFAULT_SEPARATION_OPTIONS
    );

    const karaoke = renderMixdownBuffers(
      result.stems,
      getPresetChannels('karaoke'),
      1,
      '4-stem'
    );
    const originalMix = renderMixdownBuffers(
      result.stems,
      createDefaultChannels(),
      1,
      '4-stem'
    );

    // Karaoke mixdown should differ from full mix because vocals are muted
    let diffSum = 0;
    for (let i = 0; i < karaoke.left.length; i += 1) {
      diffSum += Math.abs(karaoke.left[i] - originalMix.left[i]);
    }
    expect(diffSum).toBeGreaterThan(10);

    // Encode and decode WAV bytes
    const wavBytes = encodeStereoWav(karaoke.left, karaoke.right, sample.sampleRate);
    expect(wavBytes.byteLength).toBe(44 + karaoke.left.length * 4);

    const decoded = decodeWavPcm(wavBytes.buffer as ArrayBuffer);
    expect(decoded.sampleRate).toBe(16000);
    expect(decoded.channels).toBe(2);
    expect(decoded.left.length).toBe(karaoke.left.length);
  });
});
