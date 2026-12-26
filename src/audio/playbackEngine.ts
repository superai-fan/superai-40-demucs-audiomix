import {
  type ChannelMap,
  type SeparationMode,
  type SeparationResult,
  type StemId,
  STEM_ORDER,
  computeEffectiveGain,
} from '../types/audio';

interface ActiveStemNodes {
  source: AudioBufferSourceNode;
  gain: GainNode;
  panner: StereoPannerNode | null;
}

export class StemPlaybackEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buffers: Partial<Record<StemId, AudioBuffer>> = {};
  private activeNodes: Partial<Record<StemId, ActiveStemNodes>> = {};
  private duration = 0;
  private sampleRate = 44100;
  private mode: SeparationMode = '4-stem';
  private playing = false;
  private loop = true;
  private startCtxTime = 0;
  private pauseOffset = 0;
  private lastChannels: ChannelMap | null = null;
  private lastMasterVolume = 1;
  private onEndedCallback: (() => void) | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;

  public loadSeparation(result: SeparationResult): void {
    this.stop();
    this.duration = result.duration;
    this.sampleRate = result.sampleRate;
    this.mode = result.mode;
    this.pauseOffset = 0;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const nextBuffers: Partial<Record<StemId, AudioBuffer>> = {};
    for (const id of STEM_ORDER) {
      const stem = result.stems[id];
      const buf = ctx.createBuffer(2, stem.left.length, result.sampleRate);
      buf.getChannelData(0).set(stem.left);
      buf.getChannelData(1).set(stem.right);
      nextBuffers[id] = buf;
    }
    this.buffers = nextBuffers;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const masterGain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.analyser = analyser;
    this.analyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    return ctx;
  }

  public setOnEnded(cb: (() => void) | null): void {
    this.onEndedCallback = cb;
  }

  public setLoop(enabled: boolean): void {
    this.loop = enabled;
    for (const id of STEM_ORDER) {
      const node = this.activeNodes[id];
      if (node) {
        node.source.loop = enabled;
      }
    }
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public getDuration(): number {
    return this.duration;
  }

  public getCurrentTime(): number {
    if (!this.playing || !this.ctx) {
      return this.pauseOffset;
    }
    const elapsed = this.ctx.currentTime - this.startCtxTime;
    const pos = this.pauseOffset + elapsed;
    if (this.duration <= 0) return 0;
    if (this.loop) {
      return pos % this.duration;
    }
    return Math.min(this.duration, pos);
  }

  public getMasterLevel(): number {
    if (!this.playing || !this.analyser || !this.analyserData) return 0;
    this.analyser.getByteTimeDomainData(this.analyserData);
    let sumSq = 0;
    for (let i = 0; i < this.analyserData.length; i += 1) {
      const centered = (this.analyserData[i] - 128) / 128;
      sumSq += centered * centered;
    }
    const rms = Math.sqrt(sumSq / this.analyserData.length);
    return Math.min(1, rms * 2.8);
  }

  public updateMix(
    channels: ChannelMap,
    masterVolume: number,
    mode: SeparationMode
  ): void {
    this.lastChannels = channels;
    this.lastMasterVolume = masterVolume;
    this.mode = mode;

    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(masterVolume, now, 0.015);

    for (const id of STEM_ORDER) {
      const node = this.activeNodes[id];
      if (!node) continue;
      const effGain = computeEffectiveGain(id, channels, mode);
      node.gain.gain.setTargetAtTime(effGain, now, 0.015);
      if (node.panner) {
        node.panner.pan.setTargetAtTime(channels[id].pan, now, 0.015);
      }
    }
  }

  public async play(
    channels: ChannelMap,
    masterVolume: number,
    mode: SeparationMode,
    startAtSec?: number
  ): Promise<void> {
    this.lastChannels = channels;
    this.lastMasterVolume = masterVolume;
    this.mode = mode;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.buffers.vocals) {
      // Fallback for non-WebAudio test environment
      if (typeof startAtSec === 'number') {
        this.pauseOffset = Math.max(0, Math.min(this.duration, startAtSec));
      }
      this.playing = true;
      return;
    }

    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    this.teardownSources();

    const offset =
      typeof startAtSec === 'number'
        ? Math.max(0, Math.min(this.duration - 0.01, startAtSec))
        : this.pauseOffset >= this.duration - 0.02
          ? 0
          : this.pauseOffset;

    this.pauseOffset = offset;
    this.masterGain.gain.setValueAtTime(masterVolume, ctx.currentTime);

    const startTime = ctx.currentTime + 0.02;
    this.startCtxTime = startTime;

    for (const id of STEM_ORDER) {
      const buf = this.buffers[id];
      if (!buf) continue;
      const source = ctx.createBufferSource();
      source.buffer = buf;
      source.loop = this.loop;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(computeEffectiveGain(id, channels, mode), ctx.currentTime);

      let panner: StereoPannerNode | null = null;
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(channels[id].pan, ctx.currentTime);
        source.connect(gain);
        gain.connect(panner);
        panner.connect(this.masterGain);
      } else {
        source.connect(gain);
        gain.connect(this.masterGain);
      }

      if (id === 'vocals') {
        source.onended = () => {
          if (this.playing && !this.loop) {
            this.playing = false;
            this.pauseOffset = 0;
            this.onEndedCallback?.();
          }
        };
      }

      source.start(startTime, offset);
      this.activeNodes[id] = { source, gain, panner };
    }

    this.playing = true;
  }

  public pause(): void {
    if (!this.playing) return;
    this.pauseOffset = this.getCurrentTime();
    this.teardownSources();
    this.playing = false;
  }

  public stop(): void {
    this.teardownSources();
    this.playing = false;
    this.pauseOffset = 0;
  }

  public async seek(timeSec: number): Promise<void> {
    const clamped = Math.max(0, Math.min(this.duration, timeSec));
    if (this.playing && this.lastChannels) {
      await this.play(this.lastChannels, this.lastMasterVolume, this.mode, clamped);
    } else {
      this.pauseOffset = clamped;
    }
  }

  private teardownSources(): void {
    for (const id of STEM_ORDER) {
      const node = this.activeNodes[id];
      if (!node) continue;
      try {
        node.source.onended = null;
        node.source.stop();
        node.source.disconnect();
        node.gain.disconnect();
        node.panner?.disconnect();
      } catch {
        // Ignore already stopped sources
      }
      delete this.activeNodes[id];
    }
  }

  public dispose(): void {
    this.stop();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  public getSampleRate(): number {
    return this.sampleRate;
  }
}
