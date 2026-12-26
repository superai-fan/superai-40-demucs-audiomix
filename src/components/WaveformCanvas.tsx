import React, { useEffect, useRef, useState } from 'react';

interface WaveformCanvasProps {
  peaks: number[];
  progress: number; // 0..1
  muted: boolean;
  solo: boolean;
  label: string;
  onSeek: (ratio: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  progress,
  muted,
  solo,
  label,
  onSeek,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const computeRatioFromClientX = (clientX: number): number => {
    const el = containerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const width = Math.max(240, container.clientWidth || 560);
    const height = 76;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Subtle center baseline
    const midY = height / 2;
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    const count = peaks.length || 1;
    const slotW = width / count;
    const barW = Math.max(1.5, slotW * 0.62);
    const maxAmp = height * 0.43;
    const playX = Math.max(0, Math.min(width, progress * width));

    for (let i = 0; i < count; i += 1) {
      const peak = peaks[i] ?? 0;
      const barH = Math.max(2, peak * maxAmp * 2);
      const x = i * slotW + (slotW - barW) / 2;
      const y = midY - barH / 2;
      const isPlayed = x + barW / 2 <= playX;

      if (muted) {
        ctx.fillStyle = isPlayed ? '#CBD5E1' : '#E2E8F0';
      } else if (solo) {
        ctx.fillStyle = isPlayed ? '#16A34A' : '#94A3B8';
      } else {
        ctx.fillStyle = isPlayed ? '#0F172A' : '#CBD5E1';
      }

      ctx.fillRect(x, y, barW, barH);
    }

    // Playhead indicator line
    ctx.strokeStyle = solo ? '#16A34A' : '#0F172A';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playX, 2);
    ctx.lineTo(playX, height - 2);
    ctx.stroke();

    // Small top playhead cap
    ctx.fillStyle = solo ? '#16A34A' : '#0F172A';
    ctx.fillRect(playX - 2.5, 0, 5, 4);
  }, [peaks, progress, muted, solo]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(true);
    if (e.currentTarget.setPointerCapture) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture error in synthetic events
      }
    }
    onSeek(computeRatioFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    onSeek(computeRatioFromClientX(e.clientX));
  };

  const handlePointerUp = () => {
    setDragging(false);
  };

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={0}
      aria-label={`${label}音轨波形进度`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          onSeek(Math.min(1, progress + 0.05));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onSeek(Math.max(0, progress - 0.05));
        }
      }}
      className="relative w-full h-[76px] cursor-pointer select-none rounded-lg bg-[#F9FAFB] border border-[#E5E7EB]/80 overflow-hidden hover:border-[#94A3B8] transition-colors"
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
