import type { ChannelMap, SeparationOptions } from '../types/audio';

export interface BridgeHealthResponse {
  status: string;
  service: string;
  engine: string;
  active_jobs: number;
  total_presets: number;
  timestamp: string;
}

export interface BridgePreset {
  id: string;
  name: string;
  channels: ChannelMap;
  created_at: string;
}

export interface BridgeStemEnergy {
  rms_db: number;
  peak_db: number;
  energy_ratio: number;
}

export interface BridgeSeparationResponse {
  filename: string;
  mode: string;
  sample_rate: number;
  channels: number;
  duration_sec: number;
  stems: Record<'vocals' | 'drums' | 'bass' | 'other', BridgeStemEnergy>;
  reconstruction_rmse: number;
  energy_conservation: number;
  recommended_mix: Record<'vocals' | 'drums' | 'bass' | 'other', number>;
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
}

export async function checkBridgeHealth(
  serviceUrl: string,
  token?: string
): Promise<BridgeHealthResponse> {
  const base = normalizeBaseUrl(serviceUrl);
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const resp = await fetch(`${base}/api/health`, {
    method: 'GET',
    headers,
  });
  if (!resp.ok) {
    throw new Error(`服务响应异常 (${resp.status})`);
  }
  return (await resp.json()) as BridgeHealthResponse;
}

export async function listBridgePresets(
  serviceUrl: string,
  token?: string
): Promise<BridgePreset[]> {
  const base = normalizeBaseUrl(serviceUrl);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`${base}/api/presets`, { headers });
  if (!resp.ok) {
    throw new Error(`获取预设失败 (${resp.status})`);
  }
  const data = (await resp.json()) as { presets: BridgePreset[] };
  return data.presets ?? [];
}

export async function createBridgePreset(
  serviceUrl: string,
  name: string,
  channels: ChannelMap,
  token?: string
): Promise<BridgePreset> {
  const base = normalizeBaseUrl(serviceUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`${base}/api/presets`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name, channels }),
  });
  if (!resp.ok) {
    throw new Error(`保存预设失败 (${resp.status})`);
  }
  return (await resp.json()) as BridgePreset;
}

export async function deleteBridgePreset(
  serviceUrl: string,
  presetId: string,
  token?: string
): Promise<void> {
  const base = normalizeBaseUrl(serviceUrl);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`${base}/api/presets/${encodeURIComponent(presetId)}`, {
    method: 'DELETE',
    headers,
  });
  if (!resp.ok) {
    throw new Error(`删除预设失败 (${resp.status})`);
  }
}

export async function analyzeStemsOnBridge(
  serviceUrl: string,
  filename: string,
  wavBytes: Uint8Array,
  options: SeparationOptions,
  token?: string
): Promise<BridgeSeparationResponse> {
  const base = normalizeBaseUrl(serviceUrl);
  const params = new URLSearchParams({
    filename,
    mode: options.mode,
    bass_cutoff_hz: String(options.bassCutoffHz),
    vocal_strength: String(options.vocalStrength),
    drum_sensitivity: String(options.drumSensitivity),
  });

  const headers: Record<string, string> = { 'Content-Type': 'audio/wav' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(`${base}/api/stems/separate?${params.toString()}`, {
    method: 'POST',
    headers,
    body: wavBytes.buffer as ArrayBuffer,
  });
  if (!resp.ok) {
    throw new Error(`服务端分析失败 (${resp.status})`);
  }
  return (await resp.json()) as BridgeSeparationResponse;
}
