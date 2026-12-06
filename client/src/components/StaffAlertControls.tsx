import type { useStaffAlertAudio } from '../hooks/useStaffAlertAudio';

export function StaffAlertControls({ audio, connected }: {
  audio: ReturnType<typeof useStaffAlertAudio>;
  connected: boolean;
}) {
  return (
    <div className="toolbar" style={{ flexWrap: 'wrap' }}>
      <span className="muted" role="status">{connected ? 'Live updates connected' : 'Connecting to live updates…'}</span>
      {!audio.ready || audio.muted ? (
        <button type="button" className="btn small" onClick={() => void audio.testSound()}>Enable sound</button>
      ) : (
        <>
          <button type="button" className="btn secondary small" onClick={() => void audio.testSound()}>Test order sound</button>
          <button type="button" className="btn secondary small" onClick={() => void audio.testWaiter()}>Test waiter sound</button>
          <button type="button" className="btn ghost small" onClick={audio.mute}>Mute alerts</button>
        </>
      )}
      {audio.blocked && <span className="muted" role="status">Sound unavailable. Alerts still appear on this screen.</span>}
    </div>
  );
}
