import { useEffect, useState } from 'react';
import { alertAudioIsReady, enableAlertAudio, playKitchenChime, playWaiterCallAlert } from '../lib/audio';

const storageKey = 'pqr-kitchen-sound';

export function useStaffAlertAudio() {
  const [muted, setMuted] = useState(() => localStorage.getItem(storageKey) === 'false');
  const [ready, setReady] = useState(alertAudioIsReady);
  const [blocked, setBlocked] = useState(false);

  // Unlock browser AudioContext on the first user interaction anywhere on the page
  useEffect(() => {
    if (muted || ready) return;
    const unlock = () => {
      void enableAlertAudio().then((enabled) => {
        if (enabled) {
          setReady(true);
          setBlocked(false);
        }
      });
    };
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [muted, ready]);

  const play = (chime: () => void) => {
    if (muted) return;
    const canPlay = alertAudioIsReady();
    if (import.meta.env.DEV) console.debug('[Mesa] Staff alert audio', canPlay ? 'ready' : 'blocked');
    if (canPlay) {
      chime();
    } else {
      setReady(false);
      setBlocked(true);
    }
  };

  const testSound = async (chime = playKitchenChime) => {
    const enabled = await enableAlertAudio();
    setReady(enabled);
    setBlocked(!enabled);
    if (!enabled) return;
    localStorage.setItem(storageKey, 'true');
    setMuted(false);
    chime();
  };

  const mute = () => {
    localStorage.setItem(storageKey, 'false');
    setMuted(true);
    setBlocked(false);
  };

  return { muted, ready, blocked, play, testSound, mute, testWaiter: () => testSound(playWaiterCallAlert) };
}

export function showStaffNotification(title: string, body: string) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  } catch {
    // Some mobile browsers only support notifications via a service worker.
  }
}
