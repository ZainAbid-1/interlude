import { isRoomUsed } from './rooms';
import { useGameStore } from '../store/gameStore';
import { useRoomStore } from '../store/roomStore';
import { notify } from '../store/noticeStore';

const ROOM_LIFETIME_MS = 30 * 60 * 1000;

/**
 * Forgets the room this phone made if nobody can join it any more: codes stop
 * working after 30 minutes, and a room is good for one match.
 */
export function dropDeadRoom() {
  const r = useRoomStore.getState();
  if (!r.isHost || !r.roomId || useGameStore.getState().roomId) return;
  if (r.createdAt && Date.now() - r.createdAt > ROOM_LIFETIME_MS) {
    r.resetRoom();
    notify.info('Your room expired', 'Pick an artist to make a new one.', { icon: 'time-outline' });
    return;
  }
  const checked = r.roomId;
  void isRoomUsed(checked).then((used) => {
    const now = useRoomStore.getState();
    if (used && now.roomId === checked && !useGameStore.getState().roomId) now.resetRoom();
  });
}
