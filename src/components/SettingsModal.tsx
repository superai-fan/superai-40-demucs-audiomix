import React, { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { DEFAULT_SETTINGS, type StudioSettings } from '../types/audio';
import { checkBridgeHealth } from '../api/bridgeClient';

interface SettingsModalProps {
  open: boolean;
  settings: StudioSettings;
  onClose: () => void;
  onSave: (next: StudioSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setTestStatus('idle');
      setTestMessage('');
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleTestConnection = async () => {
    if (!draft.serviceUrl.trim()) {
      setTestStatus('error');
      setTestMessage('请先填写服务地址，留空则继续使用纯本地离线引擎');
      return;
    }
    setTestStatus('testing');
    setTestMessage('正在检测服务连通性...');
    try {
      const health = await checkBridgeHealth(draft.serviceUrl, draft.serviceToken);
      setTestStatus('ok');
      setTestMessage(`连接成功：${health.service}（运行正常）`);
    } catch (err) {
      setTestStatus('error');
      setTestMessage(
        err instanceof Error ? `连接未就绪：${err.message}` : '未能连接到指定地址'
      );
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white border border-[#E5E7EB] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E7EB]">
          <div>
            <h2 id="settings-modal-title" className="text-base font-semibold text-[#0F172A]">
              引擎与服务设置
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              默认全程本地离线运行，如需扩展分离服务可在此按需配置
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="p-1.5 rounded-lg text-[#475569] hover:text-[#0F172A] hover:bg-[#F9FAFB]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] p-3 text-xs text-[#475569]">
            <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            <span>
              所有凭据项默认留空且仅保存于当前浏览器会话内存，不预置任何外部密钥。按 Esc 可随时关闭窗口。
            </span>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setting-service-url" className="block text-xs font-medium text-[#0F172A]">
              本地加速服务地址（可选）
            </label>
            <input
              id="setting-service-url"
              type="text"
              value={draft.serviceUrl}
              onChange={(e) => setDraft((prev) => ({ ...prev, serviceUrl: e.target.value }))}
              placeholder="http://127.0.0.1:11434/v1"
              autoComplete="off"
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="setting-cloud-endpoint" className="block text-xs font-medium text-[#0F172A]">
              远端模型服务地址（可选）
            </label>
            <input
              id="setting-cloud-endpoint"
              type="text"
              value={draft.cloudEndpoint}
              onChange={(e) => setDraft((prev) => ({ ...prev, cloudEndpoint: e.target.value }))}
              placeholder="https://api.example.com/v1"
              autoComplete="off"
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label htmlFor="setting-service-token" className="block text-xs font-medium text-[#0F172A]">
                本地服务访问口令
              </label>
              <input
                id="setting-service-token"
                type="password"
                value={draft.serviceToken}
                onChange={(e) => setDraft((prev) => ({ ...prev, serviceToken: e.target.value }))}
                placeholder="默认留空"
                autoComplete="off"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="setting-model-key" className="block text-xs font-medium text-[#0F172A]">
                远端服务访问密钥
              </label>
              <input
                id="setting-model-key"
                type="password"
                value={draft.modelApiKey}
                onChange={(e) => setDraft((prev) => ({ ...prev, modelApiKey: e.target.value }))}
                placeholder="默认留空"
                autoComplete="off"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
            </div>
          </div>

          {testMessage && (
            <div
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                testStatus === 'ok'
                  ? 'border-[#16A34A]/40 bg-[#16A34A]/5 text-[#16A34A]'
                  : testStatus === 'error'
                    ? 'border-[#E5E7EB] bg-[#F9FAFB] text-[#475569]'
                    : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#475569]'
              }`}
            >
              {testStatus === 'ok' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
              <span>{testMessage}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-[#E5E7EB]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testStatus === 'testing'}
                className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F9FAFB] disabled:opacity-50"
              >
                {testStatus === 'testing' ? '检测中...' : '检测连接'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft({ ...DEFAULT_SETTINGS });
                  setTestStatus('idle');
                  setTestMessage('');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F9FAFB]"
              >
                <RotateCcw className="w-3 h-3" />
                全部清空
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A]"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-[#1E293B]"
              >
                保存设置
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
