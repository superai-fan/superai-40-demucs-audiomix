import React from 'react';
import { Download, Drum, Mic2, Music2, Waves } from 'lucide-react';
import type { StemBuffer, StemChannelState, StemId } from '../types/audio';
import { WaveformCanvas } from './WaveformCanvas';

interface StemTrackLaneProps {
  stem: StemBuffer;
  channel: StemChannelState;
  effectivelyMuted: boolean;
  progress: number;
  onChangeChannel: (stemId: StemId, patch: Partial<StemChannelState>) => void;
  onSeek: (ratio: number) => void;
  onDownloadStem: (stemId: StemId) => void;
}

function StemIcon({ id }: { id: StemId }) {
  switch (id) {
    case 'vocals':
      return <Mic2 className="w-4 h-4" />;
    case 'drums':
      return <Drum className="w-4 h-4" />;
    case 'bass':
      return <Waves className="w-4 h-4" />;
    case 'other':
    default:
      return <Music2 className="w-4 h-4" />;
  }
}

function formatPanLabel(pan: number): string {
  if (Math.abs(pan) < 0.04) return '居中';
  const pct = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `左 ${pct}%` : `右 ${pct}%`;
}

export const StemTrackLane: React.FC<StemTrackLaneProps> = ({
  stem,
  channel,
  effectivelyMuted,
  progress,
  onChangeChannel,
  onSeek,
  onDownloadStem,
}) => {
  const volumePercent = Math.round(channel.volume * 100);

  return (
    <div
      data-testid={`stem-lane-${stem.id}`}
      className={`flex flex-col lg:flex-row items-stretch rounded-xl border transition-colors bg-white ${
        channel.solo
          ? 'border-[#16A34A]'
          : effectivelyMuted
            ? 'border-[#E5E7EB] opacity-80'
            : 'border-[#E5E7EB] hover:border-[#CBD5E1]'
      }`}
    >
      {/* Left Mixer Control Strip */}
      <div className="w-full lg:w-[290px] shrink-0 p-3.5 border-b lg:border-b-0 lg:border-r border-[#E5E7EB] flex flex-col justify-between gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border ${
                channel.solo
                  ? 'bg-[#16A34A] text-white border-[#16A34A]'
                  : effectivelyMuted
                    ? 'bg-[#F9FAFB] text-[#94A3B8] border-[#E5E7EB]'
                    : 'bg-[#0F172A] text-white border-[#0F172A]'
              }`}
            >
              <StemIcon id={stem.id} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold text-[#0F172A] truncate">
                  {stem.label}
                </span>
                <span className="text-[11px] font-mono text-[#475569] bg-[#F9FAFB] border border-[#E5E7EB] px-1.5 py-0.5 rounded">
                  {stem.energyShare.toFixed(1)}%
                </span>
              </div>
              <p className="text-[11px] text-[#94A3B8] truncate">{stem.description}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onDownloadStem(stem.id)}
            title={`下载${stem.label}单轨 WAV`}
            aria-label={`下载${stem.label}单轨`}
            className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[#E5E7EB] bg-white text-[#475569] hover:text-[#0F172A] hover:border-[#0F172A] transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* M / S + Volume Fader */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={`${stem.label}静音`}
            aria-pressed={channel.muted}
            onClick={() => onChangeChannel(stem.id, { muted: !channel.muted })}
            className={`w-7 h-7 rounded-md text-xs font-semibold border transition-colors ${
              channel.muted
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#475569] border-[#E5E7EB] hover:border-[#0F172A] hover:text-[#0F172A]'
            }`}
          >
            M
          </button>
          <button
            type="button"
            aria-label={`${stem.label}独奏`}
            aria-pressed={channel.solo}
            onClick={() => onChangeChannel(stem.id, { solo: !channel.solo })}
            className={`w-7 h-7 rounded-md text-xs font-semibold border transition-colors ${
              channel.solo
                ? 'bg-[#16A34A] text-white border-[#16A34A]'
                : 'bg-white text-[#475569] border-[#E5E7EB] hover:border-[#16A34A] hover:text-[#16A34A]'
            }`}
          >
            S
          </button>

          <div className="flex-1 flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={150}
              step={1}
              aria-label={`${stem.label}音量`}
              value={volumePercent}
              onChange={(e) =>
                onChangeChannel(stem.id, {
                  volume: Number(e.target.value) / 100,
                  muted: Number(e.target.value) === 0 ? true : false,
                })
              }
              className="studio-slider flex-1"
            />
            <span className="w-10 text-right text-xs font-mono tabular-nums text-[#0F172A]">
              {volumePercent}%
            </span>
          </div>
        </div>

        {/* Stereo Pan Row */}
        <div className="flex items-center gap-2 text-[11px] text-[#475569]">
          <span className="shrink-0 text-[#94A3B8]">声像</span>
          <span className="text-[10px] font-mono text-[#94A3B8]">L</span>
          <input
            type="range"
            min={-100}
            max={100}
            step={5}
            aria-label={`${stem.label}声像`}
            value={Math.round(channel.pan * 100)}
            onDoubleClick={() => onChangeChannel(stem.id, { pan: 0 })}
            onChange={(e) =>
              onChangeChannel(stem.id, { pan: Number(e.target.value) / 100 })
            }
            className="studio-slider flex-1"
          />
          <span className="text-[10px] font-mono text-[#94A3B8]">R</span>
          <span className="w-12 text-right font-mono text-[11px] text-[#475569]">
            {formatPanLabel(channel.pan)}
          </span>
        </div>
      </div>

      {/* Right Waveform Canvas */}
      <div className="flex-1 p-3 flex flex-col justify-center gap-1.5 min-w-0">
        <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
          <span className="font-mono">
            响度 {stem.rmsDb > -90 ? `${stem.rmsDb.toFixed(1)} dB` : '-∞ dB'} · 峰值{' '}
            {stem.peakDb > -90 ? `${stem.peakDb.toFixed(1)} dB` : '-∞ dB'}
          </span>
          <span>
            {channel.solo ? (
              <span className="text-[#16A34A] font-medium">独奏监听中</span>
            ) : effectivelyMuted ? (
              <span className="text-[#94A3B8]">已静音</span>
            ) : (
              <span className="text-[#475569]">已激活</span>
            )}
          </span>
        </div>
        <WaveformCanvas
          peaks={stem.peaks}
          progress={progress}
          muted={effectivelyMuted}
          solo={channel.solo}
          label={stem.label}
          onSeek={onSeek}
        />
      </div>
    </div>
  );
};
