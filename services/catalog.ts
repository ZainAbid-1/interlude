/**
 * Music catalog: artists, songs, previews and album covers, all from Apple's
 * public iTunes Search API (no key, called straight from the phone).
 *
 * Only real artists and their own music get through:
 * - Apple's search also returns copycat profiles ("The Weeknd" with 1
 *   release, "DJ Radiohead", "Taylor Swift DV", "Atif Aslam Ai Studio"). When
 *   several profiles share a name only the one with the real catalogue is
 *   kept, and a profile whose name just wraps a bigger artist's name is
 *   dropped. Names with hidden characters or tribute/karaoke/AI wording are
 *   dropped too.
 * - A match only uses songs released under the artist's own profile, and
 *   skips karaoke, cover, sped-up, slowed, 8D and instrumental versions.
 * - Song pictures are Apple's official album artwork. Apple's free search
 *   has no artist photos, so artists are shown without a picture.
 * - Artist search is ranked by popularity (see "Ranking by popularity").
 *
 * Apple allows roughly 20 requests a minute per phone: an artist search costs
 * 3 to 6 requests (repeats are cached) and building a match costs 1.
 *
 * Artist and track ids are Apple ids (older rooms may hold Deezer ids).
 */

import { baseTitle, looksLikeSameSong, normalizeName } from './songTitles';
import { recentMatchSongs } from './songHistory';

export interface Artist {
  id: string;
  name: string;
  /** Artist picture; empty: Apple's free search has no artist photos. */
  image: string;
  thumb?: string;
}

const ITUNES = 'https://itunes.apple.com';
const REQUEST_TIMEOUT_MS = 10000;

/** Thrown when Apple can't be reached or is throttling, so the UI can say so. */
export class CatalogUnavailableError extends Error {
  constructor() {
    super('Apple Music could not be reached');
  }
}

async function getJson(url: string): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      console.warn('[catalog] HTTP', res.status, url);
      throw new CatalogUnavailableError();
    }
    return await res.json();
  } catch (e) {
    if (e instanceof CatalogUnavailableError) throw e;
    console.warn('[catalog] request failed', url, e);
    throw new CatalogUnavailableError();
  } finally {
    clearTimeout(timer);
  }
}

/** Apple artwork links end in "/100x100bb.jpg"; any size can be asked for. */
function artwork(url: string | undefined, size: number): string {
  if (!url) return '';
  return url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${size}x${size}bb.jpg`);
}

// ─── Telling real artists from copycats ──────────────────────────────

/** Invisible or direction-changing characters copycats hide in names. */
const HIDDEN_CHARS = /[­​-‏‪-‮⁠-⁯﻿]/;

/** Profile names that are never the artist themself. */
const FAKE_ARTIST_WORDS =
  /\b(karaoke|tribute|made famous|in the style of|cover band|covers|ai (studio|music|cover|covers|version|voice)|8d|nightcore|slowed|sped up|lofi|lo-fi|ringtones?|fan ?(page|club|made))\b/i;

/** Anywhere in a song or album title: never the artist's original recording. */
const FAKE_RELEASE_WORDS =
  /\b(karaoke|tribute to|made famous|in the style of|nightcore|sped up|8d audio|slowed (\+|&|and) reverb)\b/i;

/** In a title's brackets or after " - ": an altered version of the song. */
const VERSION_WORDS =
  /\b(karaoke|tribute|instrumental|8d|nightcore|slowed|sped up|reverb|acapella|a cappella|cover|ringtone)\b/i;

/** "Song (Sped Up)" / "Song - Instrumental": the bracketed and dashed parts. */
function titleDecorations(title: string): string {
  return [...(title.match(/[([][^)\]]*[)\]]/g) ?? []), title.match(/\s-\s.*$/)?.[0] ?? ''].join(' ');
}

/** Not the original recording ("Cover Me" is fine, "Song (Cover)" is not). */
function isAlteredVersion(title: string): boolean {
  return FAKE_RELEASE_WORDS.test(title) || VERSION_WORDS.test(titleDecorations(title));
}

/** Name without spaces or punctuation: "Radio Head" and "Radiohead" match. */
function compactName(name: string): string {
  return normalizeName(name).replace(/ /g, '') || name.toLowerCase().replace(/\s+/g, '');
}

/** A copycat whose catalogue is less than this share of the real one is dropped. */
const SHADOW_SHARE = 0.25;

interface Profile {
  id: string;
  name: string;
  /**
   * Has an AllMusic reference id: Apple links established artists to the
   * AllMusic music database. Copycat and spam profiles never have one.
   */
  referenced: boolean;
}

interface CheckedArtist extends Profile {
  /** Albums and singles released under this profile (up to the lookup cap). */
  releases: number;
}

/** Is `a` more likely the real artist than `b`? Reference first, then catalogue size. */
function moreReal(a: CheckedArtist, b: CheckedArtist): boolean {
  if (a.referenced !== b.referenced) return a.referenced;
  return a.releases > b.releases;
}

/**
 * Of the profiles Apple returned, keeps only real artists:
 * 1. at least one release of their own;
 * 2. one profile per name: the referenced one (see Profile), else the one
 *    with the most releases. A spam profile copying a famous name with more
 *    uploads still loses to the referenced artist;
 * 3. no unreferenced profile whose name contains a much bigger artist's
 *    name ("Taylor Swift DV", "Aubrey Drake Graham", "Arijit Singh , Arindom").
 * The order given is kept for what remains.
 */
export function keepRealArtists<T extends CheckedArtist>(list: T[]): T[] {
  const withMusic = list.filter((a) => a.releases > 0);

  const best = new Map<string, T>();
  for (const a of withMusic) {
    const key = compactName(a.name);
    const held = best.get(key);
    if (!held || moreReal(a, held)) best.set(key, a);
  }
  const unique = withMusic.filter((a) => best.get(compactName(a.name)) === a);

  return unique.filter((a) => {
    if (a.referenced) return true;
    const name = compactName(a.name);
    return !unique.some((other) => {
      if (other === a) return false;
      const otherName = compactName(other.name);
      return (
        otherName.length > 0 &&
        name !== otherName &&
        name.includes(otherName) &&
        a.releases < other.releases * SHADOW_SHARE
      );
    });
  });
}

/** Artist profiles Apple returned for a search, before any checks. */
async function searchProfiles(query: string, limit = 10): Promise<Profile[]> {
  const data = await getJson(
    `${ITUNES}/search?term=${encodeURIComponent(query)}&entity=musicArtist&limit=15`
  );
  const seen = new Set<string>();
  const out: Profile[] = [];
  for (const r of (data?.results ?? []) as any[]) {
    const id = r?.artistId != null ? String(r.artistId) : '';
    const name: string = typeof r?.artistName === 'string' ? r.artistName.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    if (HIDDEN_CHARS.test(r.artistName) || FAKE_ARTIST_WORDS.test(name)) continue;
    seen.add(id);
    out.push({ id, name, referenced: r.amgArtistId != null });
  }
  return out.slice(0, limit);
}

/** Counts each profile's own releases, in one request. */
async function checkProfiles(profiles: Profile[]): Promise<CheckedArtist[]> {
  if (profiles.length === 0) return [];
  const data = await getJson(
    `${ITUNES}/lookup?id=${profiles.map((p) => p.id).join(',')}&entity=album&limit=50`
  );
  const releases = new Map<string, number>();
  for (const r of (data?.results ?? []) as any[]) {
    if (r?.wrapperType !== 'collection') continue;
    const id = String(r.artistId);
    releases.set(id, (releases.get(id) ?? 0) + 1);
  }
  return profiles.map((p) => ({ ...p, releases: releases.get(p.id) ?? 0 }));
}

// ─── Ranking by popularity ───────────────────────────────────────────
//
// Apple publishes no stream counts, and its artist search ranks by spelling,
// not fame ("talha" listed unknown Talhas and missed Talhah Yunus). Its song
// search, though, lists the most played songs first. So each artist gets a
// popularity score from that list: every song they are credited on (lead or
// featured) adds points, more the higher the song sits. Artists are shown by
// that score; ones with no songs there follow in Apple's own order.

/** Songs looked at for popularity. */
const POPULARITY_SONGS = 200;
/** Song at position i adds 1 / (i + POSITION_DAMPING): top songs count most. */
const POSITION_DAMPING = 10;
/** Popular artists found only through songs that get looked up by name. */
const MAX_EXTRA_LOOKUPS = 3;
/** A song-only artist needs at least this score (~2 songs in the top 40). */
const MIN_EXTRA_SCORE = 0.05;

/** Each artist credited on a song: "Young Stunners, Talha Anjum & Talhah Yunus", "Song (feat. X)". */
function creditedNames(artistName: string, trackName: string): string[] {
  const featured = trackName.match(/[([]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)[)\]]/i)?.[1] ?? '';
  const parts = `${artistName}, ${featured}`
    .split(/\s*(?:,|&|\+|\/|;|\s+x\s+|\s+and\s+|\bfeat\.?\s|\bft\.?\s|\bfeaturing\b|\bwith\b|\bvs\.?\s)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  // The whole credit too, for names like "Simon & Garfunkel".
  return [...new Set([artistName.trim(), ...parts])];
}

/** Does an artist name fit what was typed? Every typed word starts a word of the name. */
export function nameFitsQuery(name: string, query: string): boolean {
  const q = normalizeName(query);
  const n = normalizeName(name);
  if (!q || !n) return name.toLowerCase().includes(query.trim().toLowerCase());
  if (compactName(name).includes(compactName(query))) return true;
  const words = n.split(' ');
  return q.split(' ').every((w) => words.some((nw) => nw.startsWith(w)));
}

interface Popularity {
  /** Score per compact artist name. */
  score: Map<string, number>;
  /** How each scored name is spelled in the credits. */
  spelling: Map<string, string>;
}

/** Popularity of every artist credited on the top songs for a search. */
export function scoreSongs(results: any[]): Popularity {
  const score = new Map<string, number>();
  const spelling = new Map<string, string>();
  results
    .filter((r) => r?.wrapperType === 'track' && typeof r.artistName === 'string')
    .forEach((r, i) => {
      const points = 1 / (i + POSITION_DAMPING);
      for (const name of creditedNames(r.artistName, String(r.trackName ?? ''))) {
        if (HIDDEN_CHARS.test(name)) continue;
        const key = compactName(name);
        if (!key) continue;
        score.set(key, (score.get(key) ?? 0) + points);
        if (!spelling.has(key)) spelling.set(key, name);
      }
    });
  return { score, spelling };
}

async function songPopularity(query: string): Promise<Popularity> {
  const data = await getJson(
    `${ITUNES}/search?term=${encodeURIComponent(query)}&entity=song&limit=${POPULARITY_SONGS}`
  );
  return scoreSongs(data?.results ?? []);
}

/**
 * Artists whose name fits what was typed first, then Apple's related
 * suggestions (kept: they rescue typos like "weekend"). Each group most
 * popular first, keeping the given order among equal scores.
 */
export function rankByPopularity<T extends { name: string }>(list: T[], pop: Popularity, query: string): T[] {
  return list
    .map((a, i) => ({
      a,
      i,
      fits: nameFitsQuery(a.name, query) ? 0 : 1,
      s: pop.score.get(compactName(a.name)) ?? 0,
    }))
    .sort((x, y) => x.fits - y.fits || y.s - x.s || x.i - y.i)
    .map((x) => x.a);
}

/** Results per typed query for this session: saves Apple's request limit. */
const searchCache = new Map<string, Artist[]>();
const SEARCH_CACHE_SIZE = 60;

/**
 * Artist search for the Create Room flow: real artists only, most popular
 * first. Throws CatalogUnavailableError when Apple can't be reached.
 */
export async function searchArtists(query: string, limit = 6): Promise<Artist[]> {
  const q = query.trim();
  if (!q) return [];
  const cacheKey = normalizeName(q) || q.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached) return cached.slice(0, limit);

  const [profiles, pop] = await Promise.all([searchProfiles(q), songPopularity(q)]);

  // Popular artists the artist search missed (other spelling, featured only).
  const known = new Set(profiles.map((p) => compactName(p.name)));
  const missing = [...pop.score.entries()]
    .filter(([key, s]) => s >= MIN_EXTRA_SCORE && !known.has(key))
    .map(([key, s]) => ({ name: pop.spelling.get(key) ?? key, s }))
    .filter((m) => nameFitsQuery(m.name, q) && !FAKE_ARTIST_WORDS.test(m.name))
    .sort((a, b) => b.s - a.s)
    .slice(0, MAX_EXTRA_LOOKUPS);
  const extra = (
    await Promise.all(
      missing.map(async (m) =>
        (await searchProfiles(m.name, 15)).filter((p) => compactName(p.name) === compactName(m.name))
      )
    )
  ).flat();

  const seen = new Set<string>();
  const all = [...profiles, ...extra].filter((p) => !seen.has(p.id) && !!seen.add(p.id));
  const real = keepRealArtists(await checkProfiles(all.slice(0, 15)));
  const ranked = rankByPopularity(real, pop, q).map(({ id, name }) => ({ id, name, image: '' }));

  if (searchCache.size >= SEARCH_CACHE_SIZE) searchCache.delete(searchCache.keys().next().value!);
  searchCache.set(cacheKey, ranked);
  return ranked.slice(0, limit);
}

// ─── Track pool generation ───────────────────────────────────────────

export interface TrackPoolItem {
  /** Apple track id. */
  trackId: string;
  trackName: string;
  albumArtUrl: string;
  previewUrl: string;
  previewSource: 'itunes';
  clipStartMs: number;
  durationMs: number;
}

export interface ArtistTrackPool {
  /** The playable tracks featured in the game. */
  tracks: TrackPoolItem[];
  /** Other songs by the artist, used as wrong answers. */
  optionNames: string[];
}

interface TrackCandidate {
  id: string;
  name: string;
  albumArtUrl: string;
  previewUrl: string;
  /** Album (or single) the track is from, to spread a match across albums. */
  albumId: string;
  /** Among the artist's best-known songs: picked first within its album. */
  popular: boolean;
  /** A demo, live recording or alternate mix: played only after studio songs. */
  altTake: boolean;
}

/** In a title's brackets or after " - ": not the version players know. */
const ALT_TAKE_WORDS =
  /\b(live|demo|rehearsal|outtake|b-side|mix|session|acoustic|take \d+)\b/i;

/** Apple lists an artist's songs most popular first; this many count as hits. */
const POPULAR_SONGS = 25;

/** Apple's preview files are 30 seconds long. */
const PREVIEW_MS = 30000;

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Orders candidates so a match spreads across the artist's albums: one song
 * from each album (popular songs first), then a second from each, and so on.
 */
function spreadAcrossAlbums<T extends TrackCandidate>(list: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const t of list) {
    const key = t.albumId || `track:${t.id}`;
    const g = groups.get(key);
    if (g) g.push(t);
    else groups.set(key, [t]);
  }
  const albums = shuffle(
    [...groups.values()].map((g) => [...shuffle(g.filter((t) => t.popular)), ...shuffle(g.filter((t) => !t.popular))])
  );
  // Albums holding a popular song go first, so rounds lean recognisable.
  albums.sort((a, b) => Number(!!b[0]?.popular) - Number(!!a[0]?.popular));
  const out: T[] = [];
  for (let i = 0; out.length < list.length; i++) {
    for (const g of albums) if (g[i]) out.push(g[i]);
  }
  return out;
}

/**
 * Puts songs the player hasn't heard recently first, then the ones heard
 * longest ago. Each group is still spread across albums.
 */
function freshestFirst<T extends TrackCandidate>(list: T[], recent: string[][]): T[] {
  const groups: T[][] = Array.from({ length: recent.length + 1 }, () => []);
  for (const t of list) {
    const ago = recent.findIndex((songs) => songs.some((n) => looksLikeSameSong(n, t.name)));
    groups[ago === -1 ? 0 : recent.length - ago].push(t);
  }
  return groups.flatMap((g) => [
    ...spreadAcrossAlbums(g.filter((t) => !t.altTake)),
    ...spreadAcrossAlbums(g.filter((t) => t.altTake)),
  ]);
}

/**
 * The artist's own songs, most popular first, one entry per song: only
 * tracks released under this artist's profile, with a preview, and never a
 * karaoke/cover/sped-up version. "Song" and "Song (Remix)" count as one.
 */
export function ownSongs(artistId: string, results: any[]): TrackCandidate[] {
  const out: TrackCandidate[] = [];
  for (const r of results) {
    if (r?.wrapperType !== 'track' || r?.kind !== 'song') continue;
    if (String(r.artistId) !== artistId) continue;
    const name: string = typeof r.trackName === 'string' ? r.trackName.trim() : '';
    if (!name || !r.previewUrl || !r.trackId) continue;
    if (HIDDEN_CHARS.test(name) || isAlteredVersion(name)) continue;
    if (isAlteredVersion(String(r.collectionName ?? ''))) continue;
    if (!baseTitle(name) || out.some((c) => looksLikeSameSong(c.name, name))) continue;
    const altTake = ALT_TAKE_WORDS.test(titleDecorations(name));
    out.push({
      id: String(r.trackId),
      name,
      albumArtUrl: artwork(r.artworkUrl100, 600),
      previewUrl: r.previewUrl,
      albumId: r.collectionId != null ? String(r.collectionId) : '',
      popular: !altTake && out.length < POPULAR_SONGS,
      altTake,
    });
  }
  return out;
}

/**
 * Picks a clip start offset for the 3-second clip: a few seconds past the
 * likely intro silence, random within a window so rounds aren't predictable.
 */
function pickClipStart(durationMs: number): number {
  const previewMs = Math.min(durationMs, PREVIEW_MS);
  const latest = Math.max(0, previewMs - 3000);
  if (latest <= 0) return 0;
  const min = 4000;
  const start = Math.min(min, latest) + Math.floor(Math.random() * Math.max(1, latest - Math.min(min, latest)));
  return Math.round(start);
}

/**
 * Builds a room's songs for an artist in one request: up to `limit` playable
 * tracks (songs the players heard least recently first, spread across
 * albums), plus the artist's other songs as wrong answers.
 * Returns no tracks when Apple can't be reached or the artist has too few.
 */
export async function getArtistTrackPool(
  artistId: string,
  artistName: string,
  limit = 10
): Promise<ArtistTrackPool> {
  try {
    if (!/^\d+$/.test(artistId)) return { tracks: [], optionNames: [] };
    const recentPromise = recentMatchSongs(artistId);
    const data = await getJson(`${ITUNES}/lookup?id=${artistId}&entity=song&limit=200`);
    const songs = ownSongs(artistId, data?.results ?? []);
    const candidates = freshestFirst(songs, await recentPromise);

    const tracks: TrackPoolItem[] = [];
    const usedPreviews = new Set<string>();
    for (const track of candidates) {
      if (tracks.length >= limit) break;
      // Every round must have its own clip.
      if (usedPreviews.has(track.previewUrl)) continue;
      usedPreviews.add(track.previewUrl);
      tracks.push({
        trackId: track.id,
        trackName: track.name,
        albumArtUrl: track.albumArtUrl,
        previewUrl: track.previewUrl,
        previewSource: 'itunes',
        durationMs: PREVIEW_MS,
        clipStartMs: pickClipStart(PREVIEW_MS),
      });
    }

    const chosen = new Set(tracks.map((t) => t.trackId));
    const optionNames = candidates
      .filter((t) => !chosen.has(t.id))
      .map((t) => t.name)
      .filter((n, i, all) => all.indexOf(n) === i);

    return { tracks, optionNames };
  } catch (e) {
    console.warn('[catalog] track pool failed for', artistName, e);
    return { tracks: [], optionNames: [] };
  }
}
