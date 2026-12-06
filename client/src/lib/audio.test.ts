import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('staff audio activation', () => {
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
