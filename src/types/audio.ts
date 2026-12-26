export type StemId = 'vocals' | 'drums' | 'bass' | 'other';

export type SeparationMode = '4-stem' | '2-stem';

export type MixPresetId =
  | 'original'
  | 'karaoke'
  | 'acapella'
  | 'no-drums'
  | 'bass-boost'
  | 'custom';

export interface SeparationOptions {
  mode: SeparationMode;
  bassCutoffHz: number;
  vocalStrength: number; // 0.3 .. 1.0
  drumSensitivity: number; // 0.2 .. 1.0
}

export interface StemBuffer {
  id: StemId;
  label: string;
  description: string;
  left: Float32Array;
  right: Float32Array;
  peaks: number[];
  rmsDb: number;
  peakDb: number;
  energyShare: number; // 0..100
}

export interface StemChannelState {
  volume: number; // 0..1.5
  muted: boolean;
  solo: boolean;
  pan: number; // -1..1
}

export type ChannelMap = Record<StemId, StemChannelState>;

export interface LoadedAudioTrack {
  name: string;
  sampleRate: number;
  duration: number;
  channels: number;
  left: Float32Array;
  right: Float32Array;
  source: 'upload' | 'sample';
}

export interface SeparationResult {
  mode: SeparationMode;
  sampleRate: number;
  duration: number;
  stems: Record<StemId, StemBuffer>;
  reconstructionRmse: number;
  elapsedMs: number;
}

export interface SavedPreset {
  id: string;
  name: string;
  channels: ChannelMap;
  createdAt: string;
}

export interface BatchQueueItem {
  id: string;
  name: string;
  file?: File;
  status: 'pending' | 'processing' | 'done' | 'error';
  presetId: MixPresetId;
  progress: number;
  duration?: number;
  downloadUrl?: string;
  downloadName?: string;
  errorMessage?: string;
}

export interface StudioSettings {
  serviceUrl: string;
  cloudEndpoint: string;
  serviceToken: string;
  modelApiKey: string;
}

export const STEM_ORDER: StemId[] = ['vocals', 'drums', 'bass', 'other'];

export const DEFAULT_SEPARATION_OPTIONS: SeparationOptions = {
  mode: '4-stem',
  bassCutoffHz: 220,
  vocalStrength: 0.85,
  drumSensitivity: 0.65,
};

export const DEFAULT_SETTINGS: StudioSettings = {
  serviceUrl: '',
  cloudEndpoint: '',
  serviceToken: '',
  modelApiKey: '',
};

export function createDefaultChannels(): ChannelMap {
  return {
    vocals: { volume: 1, muted: false, solo: false, pan: 0 },
    drums: { volume: 1, muted: false, solo: false, pan: 0 },
    bass: { volume: 1, muted: false, solo: false, pan: 0 },
    other: { volume: 1, muted: false, solo: false, pan: 0 },
  };
}

export function getPresetChannels(preset: MixPresetId): ChannelMap {
  const base = createDefaultChannels();
  switch (preset) {
    case 'karaoke':
      base.vocals.muted = true;
      base.vocals.volume = 0;
      return base;
    case 'acapella':
      base.vocals.solo = true;
      base.vocals.volume = 1.1;
      base.drums.muted = true;
      base.bass.muted = true;
      base.other.muted = true;
      return base;
    case 'no-drums':
      base.drums.muted = true;
      base.drums.volume = 0;
      return base;
    case 'bass-boost':
      base.bass.volume = 1.35;
      base.drums.volume = 1.05;
      return base;
    case 'original':
    case 'custom':
    default:
      return base;
  }
}

export function computeEffectiveGain(
  stemId: StemId,
  channels: ChannelMap,
  mode: SeparationMode
): number {
  if (mode === '2-stem' && (stemId === 'drums' || stemId === 'bass')) {
    return 0;
  }
  const activeIds: StemId[] =
    mode === '2-stem' ? ['vocals', 'other'] : STEM_ORDER;
  const anySolo = activeIds.some((id) => channels[id].solo);
  const ch = channels[stemId];
  if (ch.muted) return 0;
  if (anySolo && !ch.solo) return 0;
  return Math.max(0, Math.min(1.5, ch.volume));
}
