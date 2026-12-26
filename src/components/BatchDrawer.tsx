import React, { useRef } from 'react';
import {
  CheckCircle2,
  Download,
  FolderPlus,
  Layers,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import type { BatchQueueItem, MixPresetId } from '../types/audio';

interface BatchDrawerProps {
  open: boolean;
  items: BatchQueueItem[];
  batchPreset: MixPresetId;
  running: boolean;
  onClose: () => void;
  onChangeBatchPreset: (preset: MixPresetId) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveItem: (id: string) => void;
  onClearCompleted: () => void;
  onRunBatch: () => void;
}

const BATCH_PRESET_OPTIONS: Array<{ id: MixPresetId; label: string }> = [
  { id: 'karaoke', label: '纯伴奏卡拉OK' },
  { id: 'acapella', label: '纯人声干声' },
  { id: 'no-drums', label: '去鼓点伴奏' },
  { id: 'bass-boost', label: '低音增强混音' },
  { id: 'original', label: '原始平衡重混' },
];

export const BatchDrawer: React.FC<BatchDrawerProps> = ({
  open,
  items,
  batchPreset,
  running,
  onClose,
  onChangeBatchPreset,
  onAddFiles,
  onRemoveItem,
  onClearCompleted,
  onRunBatch,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const pendingCount = items.filter((it) => it.status === 'pending').length;
  const doneCount = items.filter((it) => it.status === 'done').length;

  return (
    <div
      role="dialog"
      aria-label="批量分离队列"
      className="fixed inset-0 z-40 flex justify-end bg-black/20"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-md h-full bg-white border-l border-[#E5E7EB] shadow-xl flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E5E7EB]">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#0F172A]" />
            <h2 className="text-sm font-semibold text-[#0F172A]">批量分离队列</h2>
            <span className="text-xs font-mono text-[#475569] bg-[#F9FAFB] border border-[#E5E7EB] px-1.5 py-0.5 rounded">
              {items.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭批量队列"
            className="p-1.5 rounded-lg text-[#475569] hover:text-[#0F172A] hover:bg-[#F9FAFB]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 border-b border-[#E5E7EB] bg-[#F9FAFB] space-y-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#475569]">
              批量导出目标方案
            </label>
            <select
              value={batchPreset}
              onChange={(e) => onChangeBatchPreset(e.target.value as MixPresetId)}
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
            >
              {BATCH_PRESET_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onAddFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:border-[#0F172A]"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              添加多首音频
            </button>
            <button
              type="button"
              disabled={running || pendingCount === 0}
              onClick={onRunBatch}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? '批量处理中...' : `开始处理 (${pendingCount})`}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
              <div className="w-10 h-10 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] flex items-center justify-center text-[#94A3B8] mb-3">
                <Layers className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-[#0F172A]">队列暂无待处理音频</p>
              <p className="text-xs text-[#94A3B8] mt-1">
                添加多首本地 WAV 或 MP3 乐曲，一键批量提取纯伴奏或纯人声干声
              </p>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#0F172A] truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-[#94A3B8] mt-0.5">
                      {item.status === 'pending' && '等待处理'}
                      {item.status === 'processing' && `分离混音中 ${item.progress}%`}
                      {item.status === 'done' && (
                        <span className="inline-flex items-center gap-1 text-[#16A34A]">
                          <CheckCircle2 className="w-3 h-3" />
                          已完成
                          {item.duration ? ` · ${item.duration.toFixed(1)} 秒` : ''}
                        </span>
                      )}
                      {item.status === 'error' && (
                        <span className="text-[#475569]">
                          处理失败：{item.errorMessage || '音频格式不支持'}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {item.status === 'done' && item.downloadUrl && (
                      <a
                        href={item.downloadUrl}
                        download={item.downloadName || `${item.name}.wav`}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:border-[#0F172A]"
                      >
                        <Download className="w-3 h-3" />
                        下载
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      aria-label={`移除 ${item.name}`}
                      className="p-1 rounded-md text-[#94A3B8] hover:text-[#0F172A]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {item.status === 'processing' && (
                  <div className="w-full h-1.5 rounded-full bg-[#F9FAFB] overflow-hidden border border-[#E5E7EB]">
                    <div
                      className="h-full bg-[#0F172A] transition-all"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {doneCount > 0 && (
          <div className="px-5 py-3 border-t border-[#E5E7EB] bg-[#F9FAFB] flex items-center justify-between text-xs text-[#475569]">
            <span>已完成 {doneCount} 项</span>
            <button
              type="button"
              onClick={onClearCompleted}
              className="text-[#0F172A] font-medium hover:underline"
            >
              清理已完成项
            </button>
          </div>
        )}
      </aside>
    </div>
  );
};
