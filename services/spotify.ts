/**
 * Music catalog client — Spotify first, Deezer as the fallback.
 *
 * Artist search and track catalogs come from the Spotify Web API — via the
 * `spotify` Supabase Edge Function, which holds the client secret on the
 * server — when it is available: best catalog + current artist photos.
 * Spotify refuses every call while the developer app's owner has no Premium
 * (HTTP 403 "Active premium subscription required for the owner of the
 * app"); on that, rate limiting or outages Spotify is put on a short
 * cooldown and Deezer's free, keyless API answers instead, so search never
 * collapses into "No artists found".
 *
 * Playable 30s previews come from iTunes first (Spotify no longer serves
 * previews to new apps, and Deezer's preview links expire after ~15
 * minutes), with Deezer previews as a last resort.
 *
 * Artist/track ids are Spotify ids (22-char base62) or Deezer ids (numeric);
 * the `spotify_*` DB columns store whichever source produced the pool.
 */

import { baseTitle, looksLikeSameSong, normalizeName } from './songTitles';
import { recentMatchSongs } from './songHistory';
import { supabase } from '../lib/supabase';

export interface SpotifyArtist {
  id: string;
  name: string;
  /** ~500px picture for larger displays. */
  image: string;
  /** ~250px picture for small avatars (search rows). Falls back to `image`. */
  thumb?: string;
}

// ─── Spotify ──────────────────────────────────────────────────────────

// Spotify is reached through the `spotify` Supabase Edge Function
// (supabase/functions/spotify). The client secret lives there as a server
// secret; it is never shipped in the app.

/** After Spotify refuses (403/429/5xx) or the proxy fails, skip it this long. */
const SPOTIFY_COOLDOWN_MS = 5 * 60 * 1000;
let spotifyDownUntil = 0;

function spotifyAvailable(): boolean {
  return supabase !== null && Date.now() >= spotifyDownUntil;
}

function markSpotifyDown(reason: string, ms = SPOTIFY_COOLDOWN_MS) {
  spotifyDownUntil = Date.now() + ms;
  console.warn(`[catalog] Spotify unavailable (${reason}); using Deezer for ${Math.round(ms / 1000)}s`);
}

/**
 * GET a Spotify endpoint through the Edge Function. Returns null on any
 * failure. `critical` calls (search) put Spotify on cooldown when refused or
 * when the proxy can't be reached (e.g. not deployed yet), so the app falls
 * back to Deezer; optional endpoints (top tracks, albums) that may be
 * restricted on their own just return null.
 */
async function spotifyGet(path: string, critical = true): Promise<any | null> {
  if (!spotifyAvailable() || !supabase) return null;
  try {
    const { data, error } = await supabase.functions.invoke('spotify', { body: { path } });
    if (error || !data || typeof data.status !== 'number') {
      if (critical) markSpotifyDown(`proxy unavailable${error?.message ? `: ${error.message}` : ''}`);
      return null;
    }
    const { status, body } = data as { status: number; body: any };
    if (status >= 200 && status < 300) return body;
    if (critical) {
      if (status === 429) {
        markSpotifyDown('rate limited', (Number(body?.retryAfter) || 30) * 1000);
      } else if (status === 403 || status >= 500) {
        const inner = body?.body ?? body;
        const detail = String(inner?.error?.message ?? inner?.error ?? inner ?? '').slice(0, 120);
        markSpotifyDown(`${status} ${detail}`.trim());
      }
    }
    return null;
  } catch (e) {
    if (critical) markSpotifyDown('request failed');
    return null;
  }
}

/** Spotify ids are 22-character base62 strings. */
function isSpotifyId(id: string): boolean {
  return /^[0-9A-Za-z]{22}$/.test(id);
}

type SpotifyImage = { url: string; width?: number | null };
function largestImage(images: SpotifyImage[] | undefined): string {
  return images?.[0]?.url ?? '';
}
function smallImage(images: SpotifyImage[] | undefined): string {
  // Spotify lists images largest first (640, 320, 160).
  return images?.find((i) => (i.width ?? 0) > 0 && (i.width ?? 0) <= 320)?.url ?? largestImage(images);
}

function parseSpotifyArtist(item: any): SpotifyArtist {
  return {
    id: item.id,
    name: item.name,
    image: largestImage(item.images),
    thumb: smallImage(item.images),
  };
}

/** Returns null when Spotify couldn't answer (vs [] for "no matches"). */
async function searchSpotifyArtists(query: string, limit: number): Promise<SpotifyArtist[] | null> {
  const data = await spotifyGet(
    `/search?q=${encodeURIComponent(query)}&type=artist&limit=${Math.min(limit, 10)}`
  );
  if (!data) return null;
  return ((data?.artists?.items ?? []) as any[]).map(parseSpotifyArtist);
}

// ─── Deezer ───────────────────────────────────────────────────────────

const DEEZER_API = 'https://api.deezer.com';

async function getJson(url: string): Promise<any | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn('[catalog] HTTP', res.status, url);
      return null;
    }
    const data = await res.json();
    // Deezer reports quota/other errors with a 200 + { error: {...} } body.
    if (data?.error) {
      console.warn('[catalog] API error', data.error?.message ?? data.error, url);
      return null;
    }
    return data;
  } catch (e) {
    console.warn('[catalog] request failed', url, e);
    return null;
  }
}

function parseDeezerArtist(item: any): SpotifyArtist {
  return {
    id: String(item.id),
    name: item.name,
    image: item.picture_big || item.picture_xl || item.picture_medium || '',
    thumb: item.picture_medium || item.picture_big || '',
  };
}

/**
 * Deezer's artist search ranks loosely (e.g. "drake" returns an obscure
 * namesake first), so results are re-ranked by fan count.
 */
async function searchDeezerArtists(query: string, limit: number): Promise<SpotifyArtist[]> {
  const data = await getJson(
    `${DEEZER_API}/search/artist?q=${encodeURIComponent(query)}&limit=${Math.max(limit, 10)}`
  );
  const items: any[] = data?.data ?? [];
  return items
    .sort((a, b) => (b?.nb_fan ?? 0) - (a?.nb_fan ?? 0))
    .slice(0, limit)
    .map(parseDeezerArtist);
}

/** Spotify first; Deezer when Spotify can't answer or finds nothing. */
/**
 * Spotify only. Deezer is used for the whole request solely when Spotify
 * fails outright (refused, cooling down, unreachable) — never mixed in, and
 * not when Spotify simply finds no matches.
 */
async function findArtists(query: string, limit: number): Promise<SpotifyArtist[]> {
  const spotify = await searchSpotifyArtists(query, limit);
  if (spotify !== null) return spotify;
  return searchDeezerArtists(query, limit);
}

/**
 * Curated "top artists" list, refreshed live (names + images) from Spotify,
 * or Deezer when Spotify is unavailable. Falls back to the static list if
 * neither can be reached.
 */
export async function getTopArtists(limit = 6): Promise<SpotifyArtist[]> {
  const queries = [
    'Radiohead',
    'Arctic Monkeys',
    'Daft Punk',
    'Tame Impala',
    'The Weeknd',
    'Taylor Swift',
    'Drake',
    'Kendrick Lamar',
  ];
  const results = await Promise.all(
    queries.map(async (name) => (await findArtists(name, 1))[0] ?? null)
  );
  const artists = results.filter((a): a is SpotifyArtist => a !== null);
  if (artists.length === 0) return FALLBACK_TOP_ARTISTS.slice(0, limit);
  return artists.slice(0, limit);
}

/**
 * Live artist search for the Create Room flow. If the catalog can't be
 * reached, falls back to filtering the curated list locally.
 */
export async function searchArtists(
  query: string,
  limit = 6
): Promise<SpotifyArtist[]> {
  const q = query.trim();
  if (!q) return [];

  const live = await findArtists(q, limit);
  if (live.length > 0) return live;

  const needle = q.toLowerCase();
  return FALLBACK_TOP_ARTISTS.filter((a) =>
    a.name.toLowerCase().includes(needle)
  ).slice(0, limit);
}

export const FALLBACK_TOP_ARTISTS: SpotifyArtist[] = [
  {
    id: 'radiohead',
    name: 'Radiohead',
    image: 'https://i.scdn.co/image/ab6761610000e5eba03696716c9ee605006047fd',
  },
  {
    id: 'arctic-monkeys',
    name: 'Arctic Monkeys',
    image: 'https://i.scdn.co/image/ab6761610000e5eb7da39dea0a72f581535571da',
  },
  {
    id: 'daft-punk',
    name: 'Daft Punk',
    image: 'https://i.scdn.co/image/ab6761610000e5ebba7bfd7835b5c1eee0c95af6e',
  },
  {
    id: 'tame-impala',
    name: 'Tame Impala',
    image: 'https://i.scdn.co/image/ab6761610000e5ebbe3e82e7b6abcdd0e29a5fbf',
  },
  {
    id: 'the-weeknd',
    name: 'The Weeknd',
    image: 'https://i.scdn.co/image/ab6761610000e5eb214f3cf1cbe7139c1ec26ffbb',
  },
];

// ─── Track pool generation ───────────────────────────────────────────

export interface TrackPoolItem {
  spotifyTrackId: string;
  trackName: string;
  albumArtUrl: string;
  previewUrl: string;
  previewSource: 'itunes' | 'deezer';
  clipStartMs: number;
  durationMs: number;
}

interface TrackCandidate {
  id: string;
  name: string;
  albumArtUrl: string;
  /** Album (or single) the track is from, to spread a match across albums. */
  albumId?: string;
  /** One of the artist's top tracks (recognisable): picked first within its album. */
  popular?: boolean;
}

/** Songs taken from any one album while gathering, so one long album can't fill the list. */
const PER_ALBUM_GATHER = 5;

/**
 * Orders candidates so a match spreads across the artist's albums: one song
 * from each album (popular songs first), then a second from each, and so on.
 * Before, one long recent album often supplied most of the ten rounds.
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

interface ResolvedPreview {
  url: string;
  source: 'itunes' | 'deezer';
  /** Length of the preview FILE (both iTunes + Deezer previews are ~30s),
   *  NOT the full track. Used to pick a clip start that actually fits. */
  durationMs: number;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

interface DeezerCandidate extends TrackCandidate {
  /** Deezer's own preview (signed, expires ~15 min) — last-resort fallback. */
  deezerPreview?: string;
}

/** Is this song already gathered, perhaps under another spelling? */
function isListed(byName: Map<string, DeezerCandidate>, name: string): boolean {
  for (const c of byName.values()) if (looksLikeSameSong(c.name, name)) return true;
  return false;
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
  return groups.flatMap((g) => spreadAcrossAlbums(g));
}

/**
 * Collects candidate tracks for a Spotify artist, deduped by title: top
 * tracks, then album/single tracks, then paged track search (the search
 * endpoint keeps working when top-tracks/albums are restricted for an app).
 */
async function collectSpotifyCandidates(
  artistId: string,
  artistName: string,
  cap = 40
): Promise<DeezerCandidate[]> {
  const byName = new Map<string, DeezerCandidate>();
  const push = (
    items: any[],
    fallbackArt = '',
    requireArtist = false,
    opts: { albumId?: string; popular?: boolean; maxNew?: number } = {}
  ) => {
    let added = 0;
    for (const t of items) {
      if (byName.size >= cap || (opts.maxNew != null && added >= opts.maxNew)) return;
      if (!t?.id || !t?.name) continue;
      if (requireArtist && !(t?.artists ?? []).some((a: any) => a?.id === artistId)) continue;
      const key = baseTitle(t.name); // "Song" and "Song (Remix)" = one song
      if (!key || byName.has(key) || isListed(byName, t.name)) continue;
      byName.set(key, {
        id: t.id,
        name: t.name,
        albumArtUrl: largestImage(t?.album?.images) || fallbackArt,
        albumId: opts.albumId ?? t?.album?.id,
        popular: !!opts.popular,
      });
      added++;
    }
  };

  // 1. Top tracks (optional endpoint — may be restricted)
  const top = await spotifyGet(`/artists/${artistId}/top-tracks?market=US`, false);
  push(top?.tracks ?? [], '', false, { popular: true });

  // 2. Albums + singles. Development-mode apps get 400 "Invalid limit" above
  //    10 albums per page, so page through 10 at a time (max 3 pages).
  // At most 12 album lookups per match: each one is a Spotify request, and
  // Spotify's limits are tight.
  let albumLookups = 0;
  for (let page = 0; page < 3 && byName.size < cap && albumLookups < 12; page++) {
    const albums = await spotifyGet(
      `/artists/${artistId}/albums?include_groups=album,single&market=US&limit=10&offset=${page * 10}`,
      false
    );
    const items: any[] = albums?.items ?? [];
    for (const album of items) {
      if (byName.size >= cap || albumLookups >= 12) break;
      albumLookups++;
      const tracks = await spotifyGet(`/albums/${album.id}/tracks?market=US&limit=50`, false);
      // A few songs per album, so the list reaches the artist's older albums too.
      push(shuffle(tracks?.items ?? []), largestImage(album?.images), true, {
        albumId: album.id,
        maxNew: PER_ALBUM_GATHER,
      });
    }
    if (items.length < 10) break;
  }

  // 3. Paged search fallback
  for (const q of [`artist:"${artistName}"`, artistName]) {
    let offset = 0;
    while (byName.size < cap && offset < cap * 4) {
      const data = await spotifyGet(
        `/search?q=${encodeURIComponent(q)}&type=track&limit=10&offset=${offset}&market=US`
      );
      const items: any[] = data?.tracks?.items ?? [];
      if (items.length === 0) break;
      push(items, '', true);
      offset += 10;
    }
  }

  return Array.from(byName.values()).slice(0, cap);
}

/**
 * Resolves a Deezer artist id. Curated fallback artists carry slug ids
 * (e.g. "radiohead"), so those are looked up by name.
 */
async function resolveDeezerArtistId(artistId: string, artistName: string): Promise<string | null> {
  if (/^\d+$/.test(artistId)) return artistId;
  const match = (await searchDeezerArtists(artistName, 1))[0];
  return match?.id ?? null;
}

/**
 * Collects candidate tracks for an artist from Deezer, deduped by title:
 * top tracks first (popular, recognisable), then album/single tracks for a
 * deeper catalog to draw distractors from.
 */
async function collectCandidates(
  artistId: string,
  cap = 40
): Promise<DeezerCandidate[]> {
  const byName = new Map<string, DeezerCandidate>();
  const push = (items: any[], fallbackArt = '', opts: { albumId?: string; popular?: boolean; maxNew?: number } = {}) => {
    let added = 0;
    for (const t of items) {
      if (byName.size >= cap || (opts.maxNew != null && added >= opts.maxNew)) return;
      // Only tracks actually credited to this artist.
      if (t?.artist?.id != null && String(t.artist.id) !== artistId) continue;
      const name: string = t?.title_short || t?.title || '';
      const key = baseTitle(name);
      if (!key || byName.has(key) || isListed(byName, name)) continue;
      byName.set(key, {
        id: String(t.id),
        name,
        albumArtUrl: t?.album?.cover_big || t?.album?.cover_xl || fallbackArt,
        deezerPreview: t?.preview || '',
        albumId: opts.albumId ?? (t?.album?.id != null ? String(t.album.id) : undefined),
        popular: !!opts.popular,
      });
      added++;
    }
  };

  // 1. Top tracks (only the first 25 count as "popular")
  const top = await getJson(`${DEEZER_API}/artist/${artistId}/top?limit=100`);
  const topList: any[] = top?.data ?? [];
  push(topList.slice(0, 25), '', { popular: true });
  push(topList.slice(25));

  // 2. Albums + singles for a deeper catalog
  if (byName.size < cap) {
    const albums = await getJson(`${DEEZER_API}/artist/${artistId}/albums?limit=50`);
    for (const album of (albums?.data ?? []) as any[]) {
      if (byName.size >= cap) break;
      const tracks = await getJson(`${DEEZER_API}/album/${album.id}/tracks?limit=50`);
      push(shuffle(tracks?.data ?? []), album?.cover_big || album?.cover_xl || '', {
        albumId: String(album.id),
        maxNew: PER_ALBUM_GATHER,
      });
    }
  }

  return Array.from(byName.values()).slice(0, cap);
}

/**
 * One iTunes search for the whole artist (instead of one per track — iTunes
 * throttles at roughly 20 requests/minute). Maps normalized track name →
 * preview URL for tracks credited to the artist.
 */
async function fetchItunesPreviews(artistName: string): Promise<Map<string, string>> {
  const byName = new Map<string, string>();
  const data = await getJson(
    `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=song&attribute=artistTerm&limit=200`
  );
  for (const r of (data?.results ?? []) as any[]) {
    if (!r?.previewUrl || !r?.trackName) continue;
    if (!sameArtistName(artistName, r.artistName ?? '')) continue;
    const key = baseTitle(r.trackName);
    if (key && !byName.has(key)) byName.set(key, r.previewUrl);
  }
  return byName;
}

/** Exact base-title lookup only; no fuzzy fallback (see sameTrackName). */
function findItunesPreview(previews: Map<string, string>, trackName: string): string | null {
  return previews.get(baseTitle(trackName)) ?? null;
}

/**
 * Resolves a free 3-second-playable preview for a track:
 * iTunes Search API first, Deezer as fallback.
 */
/**
 * Normalizes a name for tolerant comparison: lowercase, strips accents and
 * punctuation, collapses whitespace. Used to verify a preview search result
 * really is the artist + track we asked for (many songs share titles).
 */

/**
 * Same song title? Exact match on the base title only. (It used to accept
 * either title *containing* the other, so a song called "U" matched every
 * title with a "u" in it and its clip played for unrelated rounds.)
 */
function sameTrackName(query: string, candidate: string): boolean {
  const q = baseTitle(query);
  return !!q && q === baseTitle(candidate);
}

/** Each artist in a credit like "Shareh, AHSAN & Umair" or "A feat. B". */
function artistCredits(value: string): string[] {
  return value
    .split(/\s*(?:,|&|\+|\/|;|\s+x\s+|\s+and\s+|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bvs\.?)\s*/i)
    .map(normalizeName)
    .filter(Boolean);
}

/**
 * Is `artist` credited on `credit`? Exactly one of the credited names, or
 * the whole credit, must equal it — "Umair Bin Abdullah" is not "Umair".
 */
function sameArtistName(artist: string, credit: string): boolean {
  const a = normalizeName(artist);
  if (!a) return false;
  return normalizeName(credit) === a || artistCredits(credit).includes(a);
}

/**
 * Resolves a free 3-second-playable preview for a track:
 * iTunes Search API first, Deezer as fallback.
 *
 * Results are matched against BOTH the requested artist name and track name,
 * otherwise a same-titled song by a different artist can leak into the pool
 * (e.g. a cartoon "Hello Kitty" instead of the artist's track).
 */
async function resolvePreview(
  artistName: string,
  trackName: string,
  useItunes = true
): Promise<ResolvedPreview | null> {
  // 1. iTunes (rate limited ~20/min, so callers can skip it)
  if (useItunes) try {
    const term = encodeURIComponent(`${artistName} ${trackName}`);
    const res = await fetch(
      `https://itunes.apple.com/search?term=${term}&entity=song&limit=25`
    );
    if (res.ok) {
      const data = await res.json();
      const results: any[] = data?.results ?? [];
      for (const result of results) {
        if (!result?.previewUrl) continue;
        // Must actually be by the requested artist.
        if (!sameArtistName(artistName, result.artistName ?? '')) continue;
        if (!sameTrackName(trackName, result.trackName ?? '')) continue;
        // iTunes preview files are standardized to ~30 seconds regardless of
        // the full track length, so never use trackTimeMillis (full track).
        return {
          url: result.previewUrl,
          source: 'itunes',
          durationMs: 30000,
        };
      }
    }
  } catch (e) {
    // fall through to Deezer
  }

  // 2. Deezer
  try {
    const q = encodeURIComponent(`artist:"${artistName}" track:"${trackName}"`);
    const res = await fetch(`https://api.deezer.com/search?q=${q}&limit=10`);
    if (res.ok) {
      const data = await res.json();
      const results: any[] = data?.data ?? [];
      for (const result of results) {
        if (!result?.preview) continue;
        if (!sameArtistName(artistName, result?.artist?.name ?? '')) continue;
        if (!sameTrackName(trackName, result?.title ?? '')) continue;
        return { url: result.preview, source: 'deezer', durationMs: 30000 };
      }
    }
  } catch (e) {
    // no preview available
  }

  return null;
}

/**
 * Picks a clip start offset for the 3-second clip: a few seconds past the
 * likely intro silence, random within a window so rounds aren't predictable.
 */
function pickClipStart(durationMs: number): number {
  const previewMs = Math.min(durationMs, 30000); // preview files are ~30s
  const latest = Math.max(0, previewMs - 3000);
  if (latest <= 0) return 0;
  const min = 4000;
  const start = Math.min(min, latest) + Math.floor(Math.random() * Math.max(1, latest - Math.min(min, latest)));
  return Math.round(start);
}

/**
 * Builds a room track pool for an artist: up to `limit` tracks that
 * have a resolvable free preview. Returns [] if credentials are missing
 * or the catalog has no playable previews (host should pick another
 * artist or more candidates should be pulled).
 *
 * Candidates are shuffled before previews are resolved so the pool is a
 * varied slice of the catalog rather than the obvious top-10 hits.
 *
 * The same-artist tracks that DIDN'T make the playable pool are returned as
 * `optionNames` — the answer distractors. Keeping them from the artist's own
 * catalog (not the 10 featured songs) is what makes rounds unpredictable:
 * you're guessing from real tracks, just not the ones already on screen.
 */
export async function getArtistTrackPool(
  artistId: string,
  artistName: string,
  limit = 10
): Promise<ArtistTrackPool> {
  try {
    const cap = limit * 6;
    const itunesPromise = fetchItunesPreviews(artistName);
    const recentPromise = recentMatchSongs(artistId);

    // Fetch a wide slice of the catalog so we have plenty of same-artist names
    // to draw alternatives from after the playable pool is filled.
    // 1. Spotify, when this is a Spotify artist and Spotify is answering.
    let candidates: DeezerCandidate[] = [];
    if (isSpotifyId(artistId) && spotifyAvailable()) {
      candidates = freshestFirst(await collectSpotifyCandidates(artistId, artistName, cap), await recentPromise);
    }

    const itunes = await itunesPromise;
    const tracks: TrackPoolItem[] = [];
    const chosen = new Set<string>();

    // Per-track iTunes lookups are rate limited, so cap them; after that,
    // Deezer (own preview, then a Deezer search) is the fallback.
    let itunesLookupsLeft = 8;
    const usedPreviews = new Set<string>();
    const fill = async (list: DeezerCandidate[]) => {
      for (const track of list) {
        if (tracks.length >= limit) break;
        let preview: ResolvedPreview | null = null;
        const bulk = findItunesPreview(itunes, track.name);
        if (bulk) {
          preview = { url: bulk, source: 'itunes', durationMs: 30000 };
        } else {
          const useItunes = itunesLookupsLeft > 0;
          if (useItunes) itunesLookupsLeft--;
          if (track.deezerPreview && !useItunes) {
            preview = { url: track.deezerPreview, source: 'deezer', durationMs: 30000 };
          } else {
            preview = await resolvePreview(artistName, track.name, useItunes);
          }
          if (!preview && track.deezerPreview) {
            preview = { url: track.deezerPreview, source: 'deezer', durationMs: 30000 };
          }
        }
        if (!preview) continue;
        // Every round must have its own clip.
        if (usedPreviews.has(preview.url)) continue;
        usedPreviews.add(preview.url);

        chosen.add(track.id);
        tracks.push({
          spotifyTrackId: track.id,
          trackName: track.name,
          albumArtUrl: track.albumArtUrl,
          previewUrl: preview.url,
          previewSource: preview.source,
          durationMs: preview.durationMs,
          clipStartMs: pickClipStart(preview.durationMs),
        });
      }
    };

    // One source per room, never mixed: if Spotify produced any songs, the
    // room uses only those. Deezer builds the list only for a Deezer artist,
    // or when Spotify failed outright and returned nothing.
    if (candidates.length === 0) {
      const deezerId = await resolveDeezerArtistId(artistId, artistName);
      if (deezerId) {
        candidates = freshestFirst(await collectCandidates(deezerId, cap), await recentPromise);
      }
    }
    await fill(candidates);

    const optionNames = candidates
      .filter((t) => !chosen.has(t.id) && t.name)
      .map((t) => t.name)
      .filter((n, i, all) => all.indexOf(n) === i);

    return { tracks, optionNames };
  } catch (e) {
    console.warn('[catalog] track pool failed', e);
    return { tracks: [], optionNames: [] };
  }
}

export interface ArtistTrackPool {
  /** The playable tracks featured in the game (have free previews). */
  tracks: TrackPoolItem[];
  /** Other same-artist track names, usable as answer distractors. */
  optionNames: string[];
}