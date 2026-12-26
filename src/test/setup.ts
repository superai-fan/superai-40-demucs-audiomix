import '@testing-library/jest-dom/vitest';

// Mock HTMLCanvasElement.getContext cleanly for jsdom tests
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => ({
    setTransform: () => {},
    clearRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    fillRect: () => {},
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

// Mock URL.createObjectURL / revokeObjectURL if missing in jsdom
if (typeof URL !== 'undefined' && typeof URL.createObjectURL !== 'function') {
  URL.createObjectURL = () => 'blob:mock-audio-url';
  URL.revokeObjectURL = () => {};
}
