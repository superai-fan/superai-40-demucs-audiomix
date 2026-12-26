import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from '../App';

describe('SuperAI 音轨分离台 Workbench UI', () => {
  it('renders clean empty state with brand icon and zero pre-loaded fake tracks', () => {
    render(<App />);

    expect(screen.getByText('SuperAI 音轨分离台')).toBeInTheDocument();
    expect(screen.getByAltText('SuperAI 图标')).toHaveAttribute(
      'src',
      './superai-icon.svg'
    );
    expect(
      screen.getByText('拖入一首歌曲，即刻分离人声与伴奏')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('stem-lane-vocals')).not.toBeInTheDocument();
  });

  it('loads sample multitrack song, separates 4 stems, switches presets and 2-stem mode', () => {
    render(<App />);

    const loadSampleButtons = screen.getAllByRole('button', {
      name: /载入示例多轨乐曲/i,
    });
    fireEvent.click(loadSampleButtons[0]);

    // 4 synchronized stem lanes appear
    expect(screen.getByTestId('stem-lane-vocals')).toBeInTheDocument();
    expect(screen.getByTestId('stem-lane-drums')).toBeInTheDocument();
    expect(screen.getByTestId('stem-lane-bass')).toBeInTheDocument();
    expect(screen.getByTestId('stem-lane-other')).toBeInTheDocument();

    // Switch to Karaoke preset -> vocals mute toggles active
    fireEvent.click(screen.getByRole('button', { name: '纯伴奏卡拉OK' }));
    const vocalMuteBtn = screen.getByRole('button', { name: '人声静音' });
    expect(vocalMuteBtn).toHaveAttribute('aria-pressed', 'true');

    // Switch to Acapella preset -> vocals solo active
    fireEvent.click(screen.getByRole('button', { name: '纯人声干声' }));
    const vocalSoloBtn = screen.getByRole('button', { name: '人声独奏' });
    expect(vocalSoloBtn).toHaveAttribute('aria-pressed', 'true');

    // Switch to 2-stem mode -> only vocals and accompaniment lanes shown
    const twoStemButtons = screen.getAllByRole('button', { name: /2 轨/i });
    fireEvent.click(twoStemButtons[0]);
    expect(screen.getByTestId('stem-lane-vocals')).toBeInTheDocument();
    expect(screen.getByTestId('stem-lane-other')).toBeInTheDocument();
    expect(screen.queryByTestId('stem-lane-drums')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stem-lane-bass')).not.toBeInTheDocument();
  });

  it('opens settings modal with empty password credentials and closes on Escape', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: '打开设置' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    const serviceUrlInput = screen.getByLabelText(
      '本地加速服务地址（可选）'
    ) as HTMLInputElement;
    const cloudEndpointInput = screen.getByLabelText(
      '远端模型服务地址（可选）'
    ) as HTMLInputElement;
    const tokenInput = screen.getByLabelText(
      '本地服务访问口令'
    ) as HTMLInputElement;
    const modelKeyInput = screen.getByLabelText(
      '远端服务访问密钥'
    ) as HTMLInputElement;

    expect(serviceUrlInput.value).toBe('');
    expect(serviceUrlInput.placeholder).toBe('http://127.0.0.1:11434/v1');
    expect(cloudEndpointInput.value).toBe('');
    expect(cloudEndpointInput.placeholder).toBe('https://api.example.com/v1');
    expect(tokenInput.value).toBe('');
    expect(tokenInput.type).toBe('password');
    expect(modelKeyInput.value).toBe('');
    expect(modelKeyInput.type).toBe('password');

    // Escape closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
