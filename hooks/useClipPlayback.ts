import { useCallback, useEffect, useRef, useState } from 'react';
import { setAudioModeAsync, setIsAudioActiveAsync } from 'expo-audio';
import {
  createClipPlayer,
  cueClip,
  cuedAt,
  disposeClipPlayer,
  markClipDone,
  markClipInUse,
  takeClip,
} from '../services/clipCache';
import type { AudioPlayer, AudioStatus } from 'expo-audio';

export const CLIP_DURATION_MS = 3000;

const LOAD_POLL_MS = 100;
const LOAD_TIMEOUT_MS = 10000;
/** Lateness below this is inaudible; above it we skip ahead to stay in sync. */
const ALIGN_THRESHOLD_MS = 120;
/** Always leave at least this much of the clip audible when skipping ahead. */
const MIN_AUDIBLE_MS = 1000;

/**
 * Plays a 3-second slice of a preview clip, seeking to `startMs`.
 * A new player is created per source so round changes load cleanly.
 *
 * Previews are streamed, never saved to the phone (the providers' terms allow
 * streaming only). Playback starts once the stream reports it is loaded and
 * not buffering, which avoids the "silent no-op" where `play()` is called on
 * a not-yet-buffered player over a spotty mobile connection.
 *
 * `clipStarted` flips to `true` only when the player actually reports it is
 * playing (a real `playbackStatusUpdate`), NOT when `playClip()` is called.
 * Consumers use it to start progress/elapsed UI so the bar never runs ahead of
 * the audible audio while the clip is still buffering.
 */
/**
 * Runs one action on a player. A player that was already released (the round
 * moved on) throws; outside React that error would close the app.
 */
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function useClipPlayback(previewUrl: string | null, startMs: number) {
  const playerRef = useRef<AudioPlayer | null>(null);
  /** The round asked for playback: no more positioning the clip after this. */
  const playRequestedRef = useRef(false);
  const urlRef = useRef<string | null>(previewUrl);
  urlRef.current = previewUrl;
  const loadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const clipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startMsRef = useRef(startMs);
  startMsRef.current = startMs;
  /** Shared (clock-synced) instant the clip should start, if known. */
  const targetStartRef = useRef<number | null>(null);
  /** How far into the clip playback actually began, to keep the UI aligned. */
  const clipSkipRef = useRef(0);

  const [clipStarted, setClipStarted] = useState(false);

  // Configure audio mode once. Must complete before playback starts so the
  // session is active (silent mode on iOS, no-ducking on Android).
  // Also switch the audio session back on every match: if a call or another
  // app turned it off, nothing else ever would, and clips stay silent.
  useEffect(() => {
    setIsAudioActiveAsync(true)
      .catch(() => {})
      .then(() =>
        setAudioModeAsync({
          playsInSilentMode: true,
          interruptionMode: 'mixWithOthers',
        })
      )
      .catch(() => {});
  }, []);

  // Create/replace the player whenever the source changes.
  useEffect(() => {
    if (!previewUrl) {
      console.log('[useClipPlayback] previewUrl is null/empty');
      return;
    }
    console.log('[useClipPlayback] Creating player for:', previewUrl);
    // Prefer the player the game store preloaded for this round (already
    // buffered); otherwise create one now.
    markClipInUse(previewUrl);
    const preloaded = takeClip(previewUrl);
    let player: AudioPlayer;
    try {
      player = preloaded ?? createClipPlayer(previewUrl);
    } catch (e) {
      console.warn('[useClipPlayback] could not create a player', e);
      markClipDone(previewUrl);
      return;
    }
    setClipStarted(false);
    playerRef.current = player;
    playRequestedRef.current = false;
    // Not positioned yet? Use the countdown to finish getting it ready.
    if (cuedAt(previewUrl) === null) {
      cueClip(
        previewUrl,
        player,
        startMsRef.current,
        () => playerRef.current === player && !playRequestedRef.current
      );
    }

    // The player reports play/pause/position every `updateInterval` ms. We only
    // care about the first transition into playing — that is the moment audio
    // is truly audible, which is when the on-screen progress must begin.
    const statusSub = safe(() => player.addListener(
      'playbackStatusUpdate',
      (status: AudioStatus) => {
        if (status.playing) {
          setClipStarted(true);
        }
      }
    ), null);

    return () => {
      safe(() => statusSub?.remove(), undefined);
      stopClip();
      playerRef.current = null;
      markClipDone(previewUrl);
      // remove() alone doesn't free the native player on Android.
      disposeClipPlayer(player);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewUrl]);

  const startOnLoaded = useCallback((player: AudioPlayer) => {
    const start = () => {
      // If this phone is late versus the shared start, skip ahead so both
      // phones hear the same slice and stop together.
      const target = targetStartRef.current;
      const lateMs = target != null ? Date.now() - target : 0;
      const skipMs =
        lateMs > ALIGN_THRESHOLD_MS
          ? Math.min(lateMs, CLIP_DURATION_MS - MIN_AUDIBLE_MS)
          : 0;
      clipSkipRef.current = skipMs;
      const playForMs = CLIP_DURATION_MS - skipMs;

      let startSeconds = startMsRef.current / 1000;

      // Old pools can store a clip start computed against the FULL track
      // length (minutes) which exceeds the ~30s preview file. Seeking past
      // the end clamps to EOF → silence, so clamp to a window that still
      // fits the whole 3-second clip.
      if (safe(() => player.isLoaded && player.duration > 0, false)) {
        const maxStart = Math.max(0, player.duration - CLIP_DURATION_MS / 1000 - 0.02);
        if (startSeconds > maxStart) startSeconds = maxStart;
      }
      startSeconds += skipMs / 1000;

      // Already cued at this spot (the preload seeked ahead of time): play
      // right away. Seeking now is what used to cost the late phone its
      // first second or two.
      const cue = urlRef.current ? cuedAt(urlRef.current) : null;
      if (cue != null && skipMs === 0 && Math.abs(cue - startSeconds) < 0.25) {
        safe(() => player.play(), undefined);
        if (clipTimerRef.current) clearTimeout(clipTimerRef.current);
        clipTimerRef.current = setTimeout(() => {
          safe(() => player.isLoaded && player.pause(), undefined);
        }, playForMs);
        return;
      }

      if (playerRef.current !== player) return;
      safe(() => player.seekTo(startSeconds), Promise.reject(new Error('released')))
        .then(() => {
          if (playerRef.current !== player) return; // round moved on meanwhile
          safe(() => player.play(), undefined);
          if (clipTimerRef.current) clearTimeout(clipTimerRef.current);
          clipTimerRef.current = setTimeout(() => {
            safe(() => player.isLoaded && player.pause(), undefined);
          }, playForMs);
        })
        .catch(() => {
          if (playerRef.current !== player) return;
          safe(() => player.play(), undefined);
          if (clipTimerRef.current) clearTimeout(clipTimerRef.current);
          clipTimerRef.current = setTimeout(() => {
            safe(() => player.isLoaded && player.pause(), undefined);
          }, playForMs);
        });
    };

    const clearLoadTimer = () => {
      if (loadTimerRef.current) {
        clearInterval(loadTimerRef.current);
        loadTimerRef.current = null;
      }
    };

    // Immediately if already loaded and not buffering.
    if (safe(() => player.isLoaded && !player.isBuffering, false)) {
      start();
      return;
    }

    // Otherwise poll until the remote source is buffered.
    if (loadTimerRef.current) clearInterval(loadTimerRef.current);
    const startedAt = Date.now();
    loadTimerRef.current = setInterval(() => {
      if (playerRef.current !== player) {
        clearLoadTimer();
      } else if (safe(() => player.isLoaded && !player.isBuffering, false)) {
        clearLoadTimer();
        start();
      } else if (Date.now() - startedAt > LOAD_TIMEOUT_MS) {
        clearLoadTimer();
        // Fallback: try playing even if not fully loaded.
        start();
      }
    }, LOAD_POLL_MS);
  }, []);

  const stopClip = useCallback(() => {
    if (loadTimerRef.current) {
      clearInterval(loadTimerRef.current);
      loadTimerRef.current = null;
    }
    if (clipTimerRef.current) {
      clearTimeout(clipTimerRef.current);
      clipTimerRef.current = null;
    }
    const player = playerRef.current;
    if (player) safe(() => player.isLoaded && player.pause(), undefined);
  }, []);

  /**
   * Plays the clip. `targetStartAt` (local ms) is the shared instant the clip
   * should begin on both phones; if we get there late, playback skips ahead.
   */
  const playClip = useCallback((targetStartAt?: number) => {
    targetStartRef.current = targetStartAt ?? null;
    clipSkipRef.current = 0;
    playRequestedRef.current = true;
    const player = playerRef.current;
    if (!player) {
      console.log('[useClipPlayback] playClip called but no player');
      return;
    }
    // A fresh round always starts un-started so the progress bar begins at 0
    // until the player actually reports playing.
    setClipStarted(false);
    startOnLoaded(player);
  }, [startOnLoaded]);

  const getClipSkipMs = useCallback(() => clipSkipRef.current, []);

  return { playClip, stopClip, clipStarted, getClipSkipMs };
}