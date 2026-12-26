import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  Download,
  FileAudio,
  Layers,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import {
  type BatchQueueItem,
  type ChannelMap,
  DEFAULT_SEPARATION_OPTIONS,
  DEFAULT_SETTINGS,
  type LoadedAudioTrack,
  type MixPresetId,
  type SavedPreset,
  type SeparationMode,
  type SeparationOptions,
  type SeparationResult,
  STEM_ORDER,
  type StemChannelState,
  type StemId,
  type StudioSettings,
  computeEffectiveGain,
  createDefaultChannels,
  getPresetChannels,
} from './types/audio';
import { createWavBlob, decodeAudioFile } from './audio/wavCodec';
import { synthesizeSampleSong } from './audio/sampleTrack';
import { renderMixdownBuffers, separateAudioStems } from './audio/stemSeparator';
import { StemPlaybackEngine } from './audio/playbackEngine';
import { StemTrackLane } from './components/StemTrackLane';
import { SettingsModal } from './components/SettingsModal';
import { BatchDrawer } from './components/BatchDrawer';

const PRESET_PILLS: Array<{ id: MixPresetId; label: string }> = [
  { id: 'original', label: '原始全轨' },
  { id: 'karaoke', label: '纯伴奏卡拉OK' },
  { id: 'acapella', label: '纯人声干声' },
  { id: 'no-drums', label: '去鼓点' },
  { id: 'bass-boost', label: '低音增强' },
  { id: 'custom', label: '自定义混音' },
];

const BASS_CUTOFF_OPTIONS = [160, 220, 280];

function formatTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenth = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenth}`;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'audio';
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function App() {
  const engineRef = useRef<StemPlaybackEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new StemPlaybackEngine();
  }

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [track, setTrack] = useState<LoadedAudioTrack | null>(null);
  const [options, setOptions] = useState<SeparationOptions>(DEFAULT_SEPARATION_OPTIONS);
  const [separation, setSeparation] = useState<SeparationResult | null>(null);
  const [separating, setSeparating] = useState(false);

  const [channels, setChannels] = useState<ChannelMap>(() => createDefaultChannels());
  const [activePreset, setActivePreset] = useState<MixPresetId>('original');
  const [masterVolume, setMasterVolume] = useState(1);

  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [masterLevel, setMasterLevel] = useState(0);

  const [isDragActive, setIsDragActive] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);

  const [savedPresets, setSavedPresets] = useState<SavedPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchItems, setBatchItems] = useState<BatchQueueItem[]>([]);
  const [batchPreset, setBatchPreset] = useState<MixPresetId>('karaoke');
  const [batchRunning, setBatchRunning] = useState(false);

  // Sync engine callbacks and cleanup on unmount
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setOnEnded(() => {
      setIsPlaying(false);
      setCurrentTime(0);
      setMasterLevel(0);
    });
    return () => {
      engine.dispose();
    };
  }, []);

  // Animation loop for smooth playhead & level meter updates
  useEffect(() => {
    if (!isPlaying) {
      setMasterLevel(0);
      return;
    }
    let rafId = 0;
    const tick = () => {
      const engine = engineRef.current;
      if (engine && engine.isPlaying()) {
        setCurrentTime(engine.getCurrentTime());
        setMasterLevel(engine.getMasterLevel());
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Live update engine mix parameters whenever faders, pan, mute, solo, or master change
  useEffect(() => {
    engineRef.current?.updateMix(channels, masterVolume, options.mode);
  }, [channels, masterVolume, options.mode]);

  useEffect(() => {
    engineRef.current?.setLoop(loopEnabled);
  }, [loopEnabled]);

  const runSeparation = useCallback(
    (sourceTrack: LoadedAudioTrack, nextOptions: SeparationOptions) => {
      setSeparating(true);
      setErrorNotice(null);
      try {
        const result = separateAudioStems(
          sourceTrack.left,
          sourceTrack.right,
          sourceTrack.sampleRate,
          nextOptions
        );
        engineRef.current?.loadSeparation(result);
        setSeparation(result);
        setIsPlaying(false);
        setCurrentTime(0);
        setStatusNotice(
          `已完成${nextOptions.mode === '2-stem' ? '双轨人声伴奏' : '四轨'}分离（耗时 ${result.elapsedMs} ms）`
        );
      } catch (err) {
        setErrorNotice(
          err instanceof Error ? err.message : '音轨分离过程出现异常，请重试'
        );
      } finally {
        setSeparating(false);
      }
    },
    []
  );

  const handleLoadSampleTrack = useCallback(() => {
    setErrorNotice(null);
    const sample = synthesizeSampleSong(44100, 10);
    setTrack(sample);
    const freshChannels = createDefaultChannels();
    setChannels(freshChannels);
    setActivePreset('original');
    runSeparation(sample, options);
  }, [options, runSeparation]);

  const handleLoadAudioFile = useCallback(
    async (file: File) => {
      setErrorNotice(null);
      setSeparating(true);
      try {
        const decoded = await decodeAudioFile(file);
        setTrack(decoded);
        const freshChannels = createDefaultChannels();
        setChannels(freshChannels);
        setActivePreset('original');
        runSeparation(decoded, options);
      } catch (err) {
        setSeparating(false);
        setErrorNotice(
          err instanceof Error
            ? `无法解析「${file.name}」：${err.message}`
            : `无法解析「${file.name}」，请确认音频格式正确`
        );
      }
    },
    [options, runSeparation]
  );

  const handleModeChange = (nextMode: SeparationMode) => {
    if (nextMode === options.mode) return;
    const nextOptions: SeparationOptions = { ...options, mode: nextMode };
    setOptions(nextOptions);
    if (track) {
      runSeparation(track, nextOptions);
    }
  };

  const handleApplyPreset = (presetId: MixPresetId) => {
    setActivePreset(presetId);
    if (presetId !== 'custom') {
      setChannels(getPresetChannels(presetId));
    }
  };

  const handleChannelChange = (stemId: StemId, patch: Partial<StemChannelState>) => {
    setChannels((prev) => ({
      ...prev,
      [stemId]: { ...prev[stemId], ...patch },
    }));
    setActivePreset('custom');
  };

  const handleTogglePlay = async () => {
    const engine = engineRef.current;
    if (!engine || !separation) return;
    if (isPlaying) {
      engine.pause();
      setIsPlaying(false);
      setCurrentTime(engine.getCurrentTime());
    } else {
      await engine.play(channels, masterVolume, options.mode);
      setIsPlaying(true);
    }
  };

  const handleStop = () => {
    engineRef.current?.stop();
    setIsPlaying(false);
    setCurrentTime(0);
    setMasterLevel(0);
  };

  const handleSeekRatio = (ratio: number) => {
    if (!separation || !engineRef.current) return;
    const targetSec = Math.max(0, Math.min(separation.duration, ratio * separation.duration));
    setCurrentTime(targetSec);
    void engineRef.current.seek(targetSec);
  };

  const handleExportMixdown = () => {
    if (!separation || !track) return;
    const mixed = renderMixdownBuffers(
      separation.stems,
      channels,
      masterVolume,
      options.mode
    );
    const blob = createWavBlob(mixed.left, mixed.right, separation.sampleRate);
    const presetLabel =
      PRESET_PILLS.find((p) => p.id === activePreset)?.label ?? '混音';
    const outName = `${stripExtension(track.name)}_${presetLabel}.wav`;
    triggerBlobDownload(blob, outName);
    setStatusNotice(`已导出合并混音：${outName}`);
  };

  const handleDownloadStem = (stemId: StemId) => {
    if (!separation || !track) return;
    const stem = separation.stems[stemId];
    const blob = createWavBlob(stem.left, stem.right, separation.sampleRate);
    const outName = `${stripExtension(track.name)}_${stem.label}.wav`;
    triggerBlobDownload(blob, outName);
    setStatusNotice(`已导出单轨：${outName}`);
  };

  const handleDownloadAllStems = () => {
    if (!separation || !track) return;
    const visibleIds: StemId[] =
      options.mode === '2-stem' ? ['vocals', 'other'] : STEM_ORDER;
    visibleIds.forEach((id, idx) => {
      setTimeout(() => handleDownloadStem(id), idx * 180);
    });
  };

  const handleSaveCustomPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const item: SavedPreset = {
      id: `preset-${Date.now()}`,
      name: trimmed,
      channels: {
        vocals: { ...channels.vocals },
        drums: { ...channels.drums },
        bass: { ...channels.bass },
        other: { ...channels.other },
      },
      createdAt: new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    };
    setSavedPresets((prev) => [item, ...prev]);
    setNewPresetName('');
    setStatusNotice(`已保存混音方案「${trimmed}」`);
  };

  const handleAddBatchFiles = (files: FileList | File[]) => {
    const arr = Array.from(files);
    const next: BatchQueueItem[] = arr.map((file, idx) => ({
      id: `batch-${Date.now()}-${idx}`,
      name: file.name,
      file,
      status: 'pending',
      presetId: batchPreset,
      progress: 0,
    }));
    setBatchItems((prev) => [...prev, ...next]);
  };

  const handleRunBatch = async () => {
    if (batchRunning) return;
    setBatchRunning(true);
    const presetChannels = getPresetChannels(batchPreset);
    const presetName =
      PRESET_PILLS.find((p) => p.id === batchPreset)?.label ?? '混音';

    for (const item of batchItems) {
      if (item.status !== 'pending' || !item.file) continue;
      setBatchItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, status: 'processing', progress: 35 } : it
        )
      );
      try {
        const decoded = await decodeAudioFile(item.file);
        const separated = separateAudioStems(
          decoded.left,
          decoded.right,
          decoded.sampleRate,
          options
        );
        const mixed = renderMixdownBuffers(
          separated.stems,
          presetChannels,
          1,
          options.mode
        );
        const blob = createWavBlob(mixed.left, mixed.right, separated.sampleRate);
        const url = URL.createObjectURL(blob);
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: 'done',
                  progress: 100,
                  duration: decoded.duration,
                  downloadUrl: url,
                  downloadName: `${stripExtension(item.name)}_${presetName}.wav`,
                }
              : it
          )
        );
      } catch (err) {
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: 'error',
                  progress: 0,
                  errorMessage:
                    err instanceof Error ? err.message : '音频解析失败',
                }
              : it
          )
        );
      }
    }
    setBatchRunning(false);
  };

  const visibleStemIds: StemId[] = useMemo(
    () => (options.mode === '2-stem' ? ['vocals', 'other'] : STEM_ORDER),
    [options.mode]
  );

  const progressRatio =
    separation && separation.duration > 0
      ? Math.max(0, Math.min(1, currentTime / separation.duration))
      : 0;

  const handleDropFiles = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleLoadAudioFile(file);
    }
  };

  return (
    <div className="min-h-screen h-screen flex flex-col bg-white text-[#0F172A]">
      {/* Hidden Global Audio File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleLoadAudioFile(file);
            e.target.value = '';
          }
        }}
      />

      {/* Top Studio Header Bar */}
      <header className="h-14 shrink-0 bg-white border-b border-[#E5E7EB] px-4 lg:px-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="./superai-icon.svg"
            alt="SuperAI 图标"
            className="w-7 h-7 rounded-lg shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-sm font-semibold tracking-tight text-[#0F172A] truncate">
              SuperAI 音轨分离台
            </h1>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1.5 ml-2 px-2 py-0.5 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] text-[11px] text-[#475569]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
            {settings.serviceUrl.trim() ? '扩展服务已配置' : '本地离线引擎'}
          </span>
        </div>

        {/* Center Mode Switch */}
        <div className="hidden md:flex items-center rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-0.5">
          <button
            type="button"
            onClick={() => handleModeChange('4-stem')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
              options.mode === '4-stem'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            4 轨分离
          </button>
          <button
            type="button"
            onClick={() => handleModeChange('2-stem')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
              options.mode === '2-stem'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            2 轨人声伴奏
          </button>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setBatchOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F9FAFB]"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>批量队列</span>
            {batchItems.length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded bg-[#0F172A] text-white text-[10px] font-mono">
                {batchItems.length}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={!separation}
            onClick={handleExportMixdown}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出混音</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="打开设置"
            title="引擎与服务设置"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E5E7EB] bg-white text-[#475569] hover:text-[#0F172A] hover:bg-[#F9FAFB]"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Desktop Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Sidebar (#F9FAFB) */}
        <aside className="w-full lg:w-72 shrink-0 bg-[#F9FAFB] border-b lg:border-b-0 lg:border-r border-[#E5E7EB] overflow-y-auto p-4 flex flex-col gap-5">
          {/* Audio Source Dropzone */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold text-[#0F172A] tracking-wide">
              音频导入
            </h2>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragActive(true);
              }}
              onDragLeave={() => setIsDragActive(false)}
              onDrop={handleDropFiles}
              className={`rounded-xl border border-dashed p-3.5 text-center transition-colors ${
                isDragActive
                  ? 'border-[#0F172A] bg-white'
                  : 'border-[#CBD5E1] bg-white hover:border-[#94A3B8]'
              }`}
            >
              <Upload className="w-5 h-5 mx-auto text-[#475569] mb-1.5" />
              <p className="text-xs font-medium text-[#0F172A]">
                拖入 WAV / MP3 音频文件
              </p>
              <p className="text-[11px] text-[#94A3B8] mt-0.5">
                本地即时解码，无需上传云端
              </p>
              <div className="mt-3 flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B]"
                >
                  选择本地音频
                </button>
                <button
                  type="button"
                  onClick={handleLoadSampleTrack}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F9FAFB]"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  载入示例多轨乐曲
                </button>
              </div>
            </div>
          </section>

          {/* Separation Engine Parameters */}
          <section className="space-y-3 pt-3 border-t border-[#E5E7EB]">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5" />
                分离参数调优
              </h2>
              <span className="text-[11px] text-[#94A3B8]">
                {options.mode === '2-stem' ? '双轨模式' : '四轨模式'}
              </span>
            </div>

            {/* Mobile mode toggle */}
            <div className="flex md:hidden items-center rounded-lg border border-[#E5E7EB] bg-white p-0.5">
              <button
                type="button"
                onClick={() => handleModeChange('4-stem')}
                className={`flex-1 py-1 rounded-md text-xs font-medium ${
                  options.mode === '4-stem'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#475569]'
                }`}
              >
                4 轨分离
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('2-stem')}
                className={`flex-1 py-1 rounded-md text-xs font-medium ${
                  options.mode === '2-stem'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#475569]'
                }`}
              >
                2 轨伴奏
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#475569]">贝斯低通分频</span>
                <span className="font-mono text-[#0F172A]">{options.bassCutoffHz} Hz</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {BASS_CUTOFF_OPTIONS.map((hz) => (
                  <button
                    key={hz}
                    type="button"
                    onClick={() =>
                      setOptions((prev) => ({ ...prev, bassCutoffHz: hz }))
                    }
                    className={`py-1 rounded-md text-[11px] font-mono border transition-colors ${
                      options.bassCutoffHz === hz
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-[#475569] border-[#E5E7EB] hover:border-[#0F172A]'
                    }`}
                  >
                    {hz}Hz
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#475569]">人声中置提取强度</span>
                <span className="font-mono text-[#0F172A]">
                  {Math.round(options.vocalStrength * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={30}
                max={100}
                step={5}
                value={Math.round(options.vocalStrength * 100)}
                onChange={(e) =>
                  setOptions((prev) => ({
                    ...prev,
                    vocalStrength: Number(e.target.value) / 100,
                  }))
                }
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#475569]">鼓点瞬态灵敏度</span>
                <span className="font-mono text-[#0F172A]">
                  {Math.round(options.drumSensitivity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={100}
                step={5}
                value={Math.round(options.drumSensitivity * 100)}
                onChange={(e) =>
                  setOptions((prev) => ({
                    ...prev,
                    drumSensitivity: Number(e.target.value) / 100,
                  }))
                }
                className="studio-slider w-full"
              />
            </div>

            {track && (
              <button
                type="button"
                disabled={separating}
                onClick={() => runSeparation(track, options)}
                className="w-full rounded-lg border border-[#0F172A] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#0F172A] hover:text-white transition-colors disabled:opacity-50"
              >
                {separating ? '正在重新分离...' : '应用参数并重新分离'}
              </button>
            )}
          </section>

          {/* Saved Custom Mix Presets */}
          <section className="space-y-2.5 pt-3 border-t border-[#E5E7EB]">
            <h2 className="text-xs font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
              <BookmarkPlus className="w-3.5 h-3.5" />
              自定义混音方案
            </h2>
            <form onSubmit={handleSaveCustomPreset} className="flex gap-1.5">
              <input
                type="text"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="输入方案名称，如 播客降伴奏"
                className="flex-1 min-w-0 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newPresetName.trim() || !separation}
                className="shrink-0 rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-40"
              >
                保存
              </button>
            </form>

            {savedPresets.length === 0 ? (
              <p className="text-[11px] text-[#94A3B8]">
                调整各轨推子后可在此保存专属混音配置
              </p>
            ) : (
              <div className="space-y-1.5">
                {savedPresets.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setChannels({
                          vocals: { ...p.channels.vocals },
                          drums: { ...p.channels.drums },
                          bass: { ...p.channels.bass },
                          other: { ...p.channels.other },
                        });
                        setActivePreset('custom');
                        setStatusNotice(`已应用自定义方案「${p.name}」`);
                      }}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-xs font-medium text-[#0F172A] truncate">
                        {p.name}
                      </p>
                      <p className="text-[10px] text-[#94A3B8]">{p.createdAt}</p>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSavedPresets((prev) => prev.filter((item) => item.id !== p.id))
                      }
                      aria-label={`删除方案 ${p.name}`}
                      className="p-1 text-[#94A3B8] hover:text-[#0F172A]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Loaded Track Details */}
          {track && separation && (
            <section className="space-y-1.5 pt-3 border-t border-[#E5E7EB] text-xs">
              <div className="flex items-center gap-1.5 text-[#0F172A] font-semibold">
                <FileAudio className="w-3.5 h-3.5" />
                <span>当前乐曲信息</span>
              </div>
              <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-1 text-[11px] text-[#475569]">
                <p className="font-medium text-[#0F172A] truncate" title={track.name}>
                  {track.name}
                </p>
                <div className="flex justify-between">
                  <span>时长</span>
                  <span className="font-mono">{formatTime(track.duration)}</span>
                </div>
                <div className="flex justify-between">
                  <span>采样率</span>
                  <span className="font-mono">{track.sampleRate} Hz</span>
                </div>
                <div className="flex justify-between">
                  <span>能量守恒度</span>
                  <span className="font-mono text-[#16A34A]">
                    {(Math.max(0, 1 - separation.reconstructionRmse) * 100).toFixed(2)}%
                  </span>
                </div>
              </div>
            </section>
          )}

          <div className="mt-auto pt-3 border-t border-[#E5E7EB] text-[10px] leading-relaxed text-[#94A3B8]">
            SuperAI 音轨分离台 · 灵感源自开源音频分离生态（MIT 协议）
          </div>
        </aside>

        {/* Main Center Studio Canvas (#FFFFFF) */}
        <main
          className="flex-1 min-w-0 bg-white overflow-y-auto p-5 lg:p-7"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragActive(true);
          }}
          onDragLeave={() => setIsDragActive(false)}
          onDrop={handleDropFiles}
        >
          {/* Status / Error Banner */}
          {errorNotice && (
            <div
              role="alert"
              className="mb-4 flex items-center justify-between rounded-xl border border-[#0F172A] bg-[#F9FAFB] px-4 py-2.5 text-xs text-[#0F172A]"
            >
              <span>{errorNotice}</span>
              <button
                type="button"
                onClick={() => setErrorNotice(null)}
                className="text-[#475569] hover:text-[#0F172A]"
              >
                关闭
              </button>
            </div>
          )}

          {statusNotice && !errorNotice && (
            <div className="mb-4 flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-2 text-xs text-[#475569]">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                {statusNotice}
              </span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="text-[#94A3B8] hover:text-[#0F172A]"
              >
                收起
              </button>
            </div>
          )}

          {!track || !separation ? (
            /* Graceful Minimalist Empty State */
            <div className="h-full min-h-[460px] flex items-center justify-center">
              <div
                className={`w-full max-w-xl rounded-2xl border p-10 text-center transition-colors ${
                  isDragActive
                    ? 'border-[#0F172A] bg-[#F9FAFB]'
                    : 'border-[#E5E7EB] bg-white'
                }`}
              >
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F9FAFB] border border-[#E5E7EB] flex items-center justify-center text-[#0F172A] mb-5">
                  <FileAudio className="w-6 h-6" />
                </div>

                <h2 className="text-xl font-semibold tracking-tight text-[#0F172A]">
                  拖入一首歌曲，即刻分离人声与伴奏
                </h2>
                <p className="text-sm text-[#475569] mt-2 leading-relaxed max-w-md mx-auto">
                  全程本地实时处理，支持将立体声乐曲拆分为人声、鼓点、贝斯与其他伴奏四条独立音轨，自由调音、独奏监听并导出无损 WAV。
                </p>

                <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1E293B]"
                  >
                    <Upload className="w-4 h-4" />
                    选择本地音频文件
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSampleTrack}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-medium text-[#0F172A] hover:border-[#0F172A] hover:bg-[#F9FAFB]"
                  >
                    <Sparkles className="w-4 h-4" />
                    载入示例多轨乐曲
                  </button>
                </div>

                <div className="mt-8 pt-6 border-t border-[#E5E7EB] grid grid-cols-2 sm:grid-cols-4 gap-3 text-left">
                  {[
                    { title: '人声提取', desc: '中置声道与人声频带过滤' },
                    { title: '瞬态鼓点', desc: '打击包络检测分离节奏' },
                    { title: '低频贝斯', desc: '220Hz 以下低音精准分频' },
                    { title: '立体声伴奏', desc: '侧声道与和弦无损还原' },
                  ].map((item) => (
                    <div
                      key={item.title}
                      className="rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] p-3"
                    >
                      <p className="text-xs font-semibold text-[#0F172A]">{item.title}</p>
                      <p className="text-[11px] text-[#94A3B8] mt-0.5">{item.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* Active Multi-Track Studio Mixer */
            <div className="max-w-5xl mx-auto space-y-5">
              {/* Transport & Master Control Card */}
              <section className="rounded-2xl border border-[#E5E7EB] bg-white p-4 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* Playback Transport */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={isPlaying ? '暂停播放' : '开始播放'}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>暂停</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          <span>播放</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleStop}
                      aria-label="停止播放"
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#E5E7EB] bg-white text-[#475569] hover:text-[#0F172A] hover:border-[#0F172A]"
                    >
                      <Square className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setLoopEnabled((v) => !v)}
                      aria-label="循环播放"
                      aria-pressed={loopEnabled}
                      title="循环播放"
                      className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors ${
                        loopEnabled
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white text-[#475569] border-[#E5E7EB] hover:border-[#0F172A]'
                      }`}
                    >
                      <Repeat className="w-3.5 h-3.5" />
                    </button>

                    <div className="ml-2 px-3 py-1.5 rounded-lg bg-[#F9FAFB] border border-[#E5E7EB] font-mono text-xs tabular-nums text-[#0F172A]">
                      {formatTime(currentTime)}{' '}
                      <span className="text-[#94A3B8]">
                        / {formatTime(separation.duration)}
                      </span>
                    </div>
                  </div>

                  {/* Master Volume & Live Level Meter */}
                  <div className="flex items-center gap-3">
                    <div className="hidden sm:flex items-center gap-2">
                      <span className="text-[11px] text-[#94A3B8]">主电平</span>
                      <div className="w-24 h-2 rounded-full bg-[#F9FAFB] border border-[#E5E7EB] overflow-hidden">
                        <div
                          className="h-full bg-[#16A34A] transition-all duration-75"
                          style={{ width: `${Math.round(masterLevel * 100)}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Volume2 className="w-4 h-4 text-[#475569]" />
                      <input
                        type="range"
                        min={0}
                        max={130}
                        step={1}
                        aria-label="主音量"
                        value={Math.round(masterVolume * 100)}
                        onChange={(e) => setMasterVolume(Number(e.target.value) / 100)}
                        className="studio-slider w-24"
                      />
                      <span className="w-9 text-right text-xs font-mono tabular-nums text-[#0F172A]">
                        {Math.round(masterVolume * 100)}%
                      </span>
                    </div>
                  </div>
                </div>

                {/* One-Click Mix Presets Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E5E7EB]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {PRESET_PILLS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleApplyPreset(preset.id)}
                        className={`px-3 py-1 rounded-lg text-xs font-medium border transition-colors ${
                          activePreset === preset.id
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#475569] border-[#E5E7EB] hover:border-[#0F172A] hover:text-[#0F172A]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setChannels(createDefaultChannels());
                      setMasterVolume(1);
                      setActivePreset('original');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-[#475569] hover:text-[#0F172A]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    重置全部推子
                  </button>
                </div>
              </section>

              {/* Multi-Track Synchronized Stems */}
              <section className="space-y-3" aria-label="分轨混音台">
                {visibleStemIds.map((stemId) => {
                  const stem = separation.stems[stemId];
                  const ch = channels[stemId];
                  const effGain = computeEffectiveGain(stemId, channels, options.mode);
                  return (
                    <StemTrackLane
                      key={stemId}
                      stem={stem}
                      channel={ch}
                      effectivelyMuted={effGain <= 0}
                      progress={progressRatio}
                      onChangeChannel={handleChannelChange}
                      onSeek={handleSeekRatio}
                      onDownloadStem={handleDownloadStem}
                    />
                  );
                })}
              </section>

              {/* Energy Distribution & Export Bar */}
              <section className="rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#0F172A]">各音轨能量分布</span>
                    <span className="text-[11px] text-[#94A3B8]">
                      拖动上方任意波形即可同步定位播放指针
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-white border border-[#E5E7EB] overflow-hidden flex">
                    {visibleStemIds.map((id, idx) => {
                      const share = separation.stems[id].energyShare;
                      const shades = [
                        'bg-[#0F172A]',
                        'bg-[#475569]',
                        'bg-[#64748B]',
                        'bg-[#CBD5E1]',
                      ];
                      return (
                        <div
                          key={id}
                          title={`${separation.stems[id].label}: ${share}%`}
                          className={`${shades[idx % shades.length]} h-full`}
                          style={{ width: `${Math.max(2, share)}%` }}
                        />
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#475569]">
                    {visibleStemIds.map((id, idx) => {
                      const dots = [
                        'bg-[#0F172A]',
                        'bg-[#475569]',
                        'bg-[#64748B]',
                        'bg-[#CBD5E1]',
                      ];
                      return (
                        <span key={id} className="inline-flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full ${dots[idx % dots.length]}`} />
                          {separation.stems[id].label}{' '}
                          <span className="font-mono text-[#0F172A]">
                            {separation.stems[id].energyShare.toFixed(1)}%
                          </span>
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadAllStems}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:border-[#0F172A]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    导出全部单轨
                  </button>
                  <button
                    type="button"
                    onClick={handleExportMixdown}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    导出合并混音 .wav
                  </button>
                </div>
              </section>
            </div>
          )}
        </main>
      </div>

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          setSettings(next);
          setStatusNotice('引擎设置已更新');
        }}
      />

      {/* Batch Queue Drawer */}
      <BatchDrawer
        open={batchOpen}
        items={batchItems}
        batchPreset={batchPreset}
        running={batchRunning}
        onClose={() => setBatchOpen(false)}
        onChangeBatchPreset={setBatchPreset}
        onAddFiles={handleAddBatchFiles}
        onRemoveItem={(id) =>
          setBatchItems((prev) => prev.filter((item) => item.id !== id))
        }
        onClearCompleted={() =>
          setBatchItems((prev) => prev.filter((item) => item.status !== 'done'))
        }
        onRunBatch={handleRunBatch}
      />
    </div>
  );
}

export default App;
