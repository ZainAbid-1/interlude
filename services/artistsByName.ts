/**
 * Artists the server only knows by name (leaderboard, head to head).
 *
 * Matches from before the switch to Apple's catalog have no picture: theirs
 * was hosted by Spotify and has been removed. The name is enough to find the
 * artist in Apple's catalog, and with that their photo or an album cover.
 *
 * Apple allows roughly 20 requests a minute per phone, shared with the artist
 * search, so only the first few names are asked for at once. What was found
 * is kept on the phone.
 */

import { useEffect, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { Artist, findArtistByName } from './catalog';
import { loadArtistPhotos } from './artistPhotos';

const CACHE_KEY = 'interlude.artistsByName.v1';
const CACHE_MS = 90 * 24 * 60 * 60 * 1000;
const CACHE_SIZE = 200;
/** Looked up side by side. */
const BATCH = 3;
/** Names looked up without waiting; the rest follow one batch at a time. */
const FAST = 9;
const PAUSE_MS = 15000;

interface Known extends Artist {
  /** When it was looked up (ms). */
  at: number;
}

/** null = looked up, not in Apple's catalog (asked again next session). */
const useNames = create<{ artists: Record<string, Known | null> }>(() => ({ artists: {} }));

const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

let cacheRead: Promise<void> | null = null;
function readCache(): Promise<void> {
  cacheRead ??= AsyncStorage.getItem(CACHE_KEY)
    .then((raw) => {
      const saved: Record<string, Known> = raw ? JSON.parse(raw) : {};
      const fresh = Object.entries(saved).filter(([, a]) => a?.id && Date.now() - a.at < CACHE_MS);
      useNames.setState((s) => ({ artists: { ...Object.fromEntries(fresh), ...s.artists } }));
    })
    .catch(() => {});
  return cacheRead;
}

function writeCache() {
  const found = Object.entries(useNames.getState().artists)
    .filter((e): e is [string, Known] => !!e[1])
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, CACHE_SIZE);
  AsyncStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(found))).catch(() => {});
}

/** Waiting names by key, in the order they are shown. */
const queue = new Map<string, string>();
let working = false;

async function workThroughQueue() {
  if (working) return;
  working = true;
  let asked = 0;
  try {
    while (queue.size > 0) {
      if (asked >= FAST) await new Promise((r) => setTimeout(r, PAUSE_MS));
      const batch = [...queue].slice(0, BATCH);
      asked += batch.length;
      const found = await Promise.all(batch.map(([, name]) => findArtistByName(name)));
      const at = Date.now();
      useNames.setState((s) => ({
        artists: {
          ...s.artists,
          ...Object.fromEntries(batch.map(([key], i) => [key, found[i] && { ...found[i], at }])),
        },
      }));
      batch.forEach(([key]) => queue.delete(key));
      writeCache();
      void loadArtistPhotos(found.flatMap((a) => (a ? [a.id] : [])));
    }
  } catch {
    // Apple can't be reached or is throttling: tried again on the next visit.
    queue.clear();
  } finally {
    working = false;
  }
}

async function findArtists(names: string[]) {
  await readCache();
  const { artists } = useNames.getState();
  const known: string[] = [];
  for (const name of names) {
    const key = keyOf(name);
    if (!key) continue;
    if (key in artists) {
      const a = artists[key];
      if (a) known.push(a.id);
    } else queue.set(key, name);
  }
  void loadArtistPhotos(known);
  void workThroughQueue();
}

/**
 * Looks these artists up and returns the ones found so far. Pass a memoised
 * list: a new list also retries names that couldn't be looked up before.
 */
export function useArtistsByName(names: string[]): Artist[] {
  const artists = useNames((s) => s.artists);
  useEffect(() => {
    if (names.length > 0) void findArtists(names);
  }, [names]);
  return useMemo(
    () => [...new Set(names.map(keyOf))].flatMap((key) => artists[key] ?? []),
    [names, artists]
  );
}

/** One artist, if already found (see useArtistsByName). */
export function useArtistNamed(name: string): Artist | null {
  return useNames((s) => s.artists[keyOf(name)]) ?? null;
}
