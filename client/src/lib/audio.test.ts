import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('staff audio activation', () => {
  it.each([
    ['playKitchenChime', 2],
    ['playWaiterCallAlert', 6]
  ] as const)('%s schedules its tones after audio is enabled', async (play, toneCount) => {
    const start = vi.fn();
    const stop = vi.fn();
    const connectOutput = vi.fn();
    const destination = {};
    class TestAudioContext {
      state = 'suspended';
      currentTime = 1;
      destination = destination;
      async resume() { this.state = 'running'; }
      createOscillator() {
        return { frequency: { setValueAtTime: vi.fn() }, connect: vi.fn(), start, stop };
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: connectOutput
        };
      }
    }
    vi.stubGlobal('window', { AudioContext: TestAudioContext, setTimeout, clearTimeout });
    const audio = await import('./audio');
    await expect(audio.enableAlertAudio()).resolves.toBe(true);
    audio[play]();
    expect(start).toHaveBeenCalledTimes(toneCount);
    expect(stop).toHaveBeenCalledTimes(toneCount);
    expect(connectOutput).toHaveBeenCalledTimes(toneCount);
    expect(connectOutput).toHaveBeenCalledWith(destination);
  });

  it('reports ready only after a suspended audio context resumes', async () => {
    class TestAudioContext {
      state = 'suspended';
      async resume() { this.state = 'running'; }
    }
    vi.stubGlobal('window', { AudioContext: TestAudioContext, setTimeout, clearTimeout });
    const { alertAudioIsReady, enableAlertAudio } = await import('./audio');
    expect(alertAudioIsReady()).toBe(false);
    await expect(enableAlertAudio()).resolves.toBe(true);
    expect(alertAudioIsReady()).toBe(true);
  });

  it('reports blocked playback without rejecting', async () => {
    class TestAudioContext {
      state = 'suspended';
      async resume() { throw new Error('Playback blocked'); }
    }
    vi.stubGlobal('window', { AudioContext: TestAudioContext, setTimeout, clearTimeout });
    const { alertAudioIsReady, enableAlertAudio } = await import('./audio');
    await expect(enableAlertAudio()).resolves.toBe(false);
    expect(alertAudioIsReady()).toBe(false);
  });
});
