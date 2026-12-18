import { audienceTarget, HEARTBEAT_MS, sessionId } from './audience.js';
import { activeProfile, signedUser, rememberChannel } from './profiles.js';
import { isAdultChannel } from './mobile-catalog.js';

/** A private record starts only when playback begins and survives pauses/source changes. */
export function viewingSession(shared, item, id = sessionId(), publicPresence = false) {
  let rememberedChannel = false;
  const ownerProfile = activeProfile()?.id, ownerUid = signedUser()?.uid;
  let record = null, started = false, publicStarted = false, playing = false, closed = false, timer;
  const target = audienceTarget(item);
  let queue = Promise.resolve();
  const write = action => {
    queue = queue.then(async () => {
      const f = await shared();
      await action(f);
    }).catch(() => {});
  };
  const beat = () => write(async f => {
    if (!playing || closed) return;
    if (publicPresence) {
      publicStarted = true;
      f.beat(id, target).catch(() => {});
    }
    const user = f.auth.currentUser;
    if (!user || user.isAnonymous) return;
    record ||= {
      uid: user.uid, id, target, title: String(item.name || '').slice(0, 250),
      profile: String(activeProfile()?.name || '').slice(0, 24), device: 'web',
    };
    if (record.uid === user.uid && await f.showViewing(record, !started)) started = true;
  });
  const hide = finished => write(async f => {
    if (publicStarted) f.leave(id).catch(() => {});
    if (started) await f.hideViewing(record, finished);
  });
  return {
    watching(value) {
      if (closed || playing === value) return;
      playing = value;
      clearInterval(timer);
      if (playing) {
        if (!rememberedChannel && ownerUid && signedUser()?.uid === ownerUid && ownerProfile && activeProfile()?.id === ownerProfile && !item.vod && !item.event && !item.pending && !isAdultChannel(item)) {
          rememberedChannel = true;
          rememberChannel(item.id);
        }
        beat();
        timer = setInterval(beat, HEARTBEAT_MS);
      } else hide(false);
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      hide(true);
    },
  };
}

export const viewerDevice = device => ({ web: 'Web', android: 'Android', tv: 'Android TV', iptv: 'App IPTV · apertura' })[device] || 'Dispositivo desconocido';
