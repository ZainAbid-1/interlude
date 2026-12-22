/**
 * Artist photos: freely licensed ones from Wikimedia Commons, no key needed.
 *
 * Wikidata stores each artist's Apple Music id (property P2850), so artists
 * are matched by the exact id the catalog uses, never by name. It leads to
 * the photo Wikidata has and the lead photos editors of a few Wikipedias
 * chose. Those often differ by years, so the one taken most recently is used.
 *
 * The licences ask for the photographer to be credited, so every photo comes
 * with its author and licence, and one without them is not used. Artists with
 * no free photo keep their Apple album cover (see catalog.ts).
 *
 * Photos are extra: any failure here only means the cover stays.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { create } from 'zustand';

export interface ArtistPhoto {
  url: string;
  /** Width / height. */
  ratio: number;
  author: string;
  license: string;
  /** The photo's page on Wikimedia Commons. */
  page: string;
  /** When it was looked up (ms). */
  at: number;
}

const CACHE_KEY = 'interlude.artistPhotos.v1';
const CACHE_SIZE = 200;
const CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
const ATTEMPTS = 3;
/** Told to slow down: pause this long, then a bit longer. */
const BUSY_WAIT_MS = 1500;
/** Wikimedia serves a fixed set of widths; 250 covers the largest use (72pt). */
const WIDTH = 250;

/** Wikimedia asks apps to name themselves. Browsers don't allow setting it. */
export const WIKIMEDIA_HEADERS: Record<string, string> | undefined =
  Platform.OS === 'web' ? undefined : { 'User-Agent': 'MusicQuizApp/1.0 (artist photos)' };

interface PhotoState {
  /** Per Apple artist id; null = looked up, no usable photo. */
  photos: Record<string, ArtistPhoto | null>;
}

export const useArtistPhotos = create<PhotoState>(() => ({ photos: {} }));

async function getJson(url: string): Promise<any> {
  let last: unknown;
  // Wikimedia connections are sometimes reset; a second try usually works.
  for (let i = 0; i < ATTEMPTS; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: WIKIMEDIA_HEADERS });
      if (res.ok) return await res.json();
      last = new Error(`HTTP ${res.status}`);
      if (res.status === 429) await new Promise((r) => setTimeout(r, BUSY_WAIT_MS * (i + 1)));
      else if (res.status < 500) break;
    } catch (e) {
      last = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}

function plainText(html: unknown): string {
  return String(html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;|\s+/g, ' ')
    .trim();
}

/** Wikipedias asked for their lead photo; together these had the newest ones. */
const WIKIS = ['en', 'it', 'pt'];
/** Most titles the API takes in one request. */
const TITLES_PER_REQUEST = 50;

interface Found {
  /** Candidate file names, preferred first. */
  files: string[];
  /** Has died: a "newer" picture is only a later upload, so order decides. */
  dead: boolean;
}

/** What Wikidata knows about an artist. */
interface Facts {
  /** Wikidata's own photo. */
  own?: string;
  dead: boolean;
  /** Article title per Wikipedia in WIKIS. */
  titles: Record<string, string>;
  /** Wikipedia languages (and sister projects) with a page about them. */
  pages: number;
}

/** Kept per id for the session: the search ranking and the photos both ask. */
const facts = new Map<string, Promise<Facts | undefined>>();

/** Apple artist id → facts; ids Wikidata doesn't know are left out. Rejects if it can't be reached. */
async function getFacts(ids: string[]): Promise<Map<string, Facts>> {
  const wanted = [...new Set(ids)].filter((id) => /^\d+$/.test(id));
  const missing = wanted.filter((id) => !facts.has(id));
  if (missing.length > 0) {
    const request = askWikidata(missing);
    for (const id of missing) {
      const one = request.then((all) => all.get(id));
      // Forget a failure, so the next search tries again.
      one.catch(() => facts.delete(id));
      facts.set(id, one);
    }
  }
  const out = new Map<string, Facts>();
  for (const id of wanted) {
    const f = await facts.get(id);
    if (f) out.set(id, f);
  }
  return out;
}

/**
 * How widely known each artist is: the number of Wikipedia languages with a
 * page about them (The Weeknd about 100, a local newcomer 0). Null when it
 * can't be found out in time.
 */
export async function wikipediaReach(ids: string[], waitMs: number): Promise<Map<string, number> | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  const known = await Promise.race([getFacts(ids).catch(() => null), late]);
  clearTimeout(timer);
  return known && new Map([...known].map(([id, f]) => [id, f.pages]));
}

async function askWikidata(ids: string[]): Promise<Map<string, Facts>> {
  const sites = WIKIS.map((w) => `<https://${w}.wikipedia.org/>`).join(' ');
  const query =
    `SELECT ?id ?img ?died ?pages ?page WHERE { VALUES ?id { ${ids.map((id) => `"${id}"`).join(' ')} } ` +
    `?artist wdt:P2850 ?id ; wikibase:sitelinks ?pages . OPTIONAL { ?artist wdt:P18 ?img } OPTIONAL { ?artist wdt:P570 ?died } ` +
    `OPTIONAL { VALUES ?site { ${sites} } ?page schema:about ?artist ; schema:isPartOf ?site } }`;
  const data = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`);

  const artists = new Map<string, Facts>();
  for (const row of data?.results?.bindings ?? []) {
    const id = row?.id?.value;
    if (!id) continue;
    const a = artists.get(id) ?? { dead: false, titles: {}, pages: 0 };
    artists.set(id, a);
    if (row.img) a.own ??= fileName(String(row.img.value).split('/').pop() ?? '');
    if (row.died) a.dead = true;
    a.pages = Math.max(a.pages, Number(row.pages?.value) || 0);
    const page = String(row.page?.value ?? '').match(/^https:\/\/(\w+)\.wikipedia\.org\/wiki\/(.+)$/);
    if (page) a.titles[page[1]] = fileName(page[2]);
  }
  return artists;
}

/** Apple artist id → candidate photos. */
async function findFiles(ids: string[]): Promise<Map<string, Found>> {
  const artists = await getFacts(ids);
  const lead = await Promise.all(
    WIKIS.map(async (wiki) => {
      const titles = [...artists.values()].map((a) => a.titles[wiki]).filter(Boolean);
      // One Wikipedia failing only means its photo isn't considered.
      return titles.length ? leadPhotos(wiki, titles).catch(() => new Map<string, string>()) : new Map<string, string>();
    })
  );

  const out = new Map<string, Found>();
  for (const [id, a] of artists) {
    const [en, ...others] = WIKIS.map((wiki, i) => lead[i].get(a.titles[wiki]));
    const files = [en, a.own, ...others].filter((f): f is string => !!f);
    out.set(id, { files: [...new Set(files)], dead: a.dead });
  }
  return out;
}

function fileName(encoded: string): string {
  return decodeURIComponent(encoded).replace(/_/g, ' ');
}

/** Article title → file name of its lead photo (free ones only). */
async function leadPhotos(wiki: string, titles: string[]): Promise<Map<string, string>> {
  const data = await getJson(
    `https://${wiki}.wikipedia.org/w/api.php?action=query&format=json&origin=*&prop=pageimages` +
      `&piprop=name&pilicense=free&pilimit=50&titles=${encodeURIComponent(titles.join('|'))}`
  );
  const out = new Map<string, string>();
  for (const page of Object.values<any>(data?.query?.pages ?? {})) {
    if (page?.pageimage) out.set(page.title, fileName(encodeURIComponent(page.pageimage)));
  }
  return out;
}

type DatedPhoto = ArtistPhoto & { year: number };

/**
 * File name → photo with its credit. Asked through English Wikipedia, which
 * knows every Commons file: the Commons address itself is cut off on some
 * networks (seen in Pakistan).
 */
async function describeFiles(names: string[]): Promise<Map<string, DatedPhoto>> {
  const data = await getJson(
    'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&prop=imageinfo' +
      `&iiprop=url%7Cextmetadata&iiurlwidth=${WIDTH}` +
      '&iiextmetadatafilter=Artist%7CLicenseShortName%7CDateTimeOriginal' +
      `&titles=${encodeURIComponent(names.map((n) => `File:${n}`).join('|'))}`
  );
  const out = new Map<string, DatedPhoto>();
  for (const page of Object.values<any>(data?.query?.pages ?? {})) {
    const info = page?.imageinfo?.[0];
    const license = plainText(info?.extmetadata?.LicenseShortName?.value);
    const author = plainText(info?.extmetadata?.Artist?.value);
    if (!info?.thumburl || !license || !author) continue;
    out.set(String(page.title).replace(/^File:/, ''), {
      url: String(info.thumburl).split('?')[0],
      ratio: info.thumbwidth / info.thumbheight || 1,
      author: author.length > 60 ? `${author.slice(0, 57)}...` : author,
      license,
      page: info.descriptionurl,
      at: Date.now(),
      year: Number(plainText(info.extmetadata.DateTimeOriginal?.value).match(/\b(?:19|20)\d\d\b/)?.[0] ?? 0),
    });
  }
  return out;
}

/** The newest photo, or the preferred one when the date says nothing. */
function pickPhoto(found: Found | undefined, details: Map<string, DatedPhoto>): ArtistPhoto | null {
  const usable = (found?.files ?? []).map((f) => details.get(f)).filter((p): p is DatedPhoto => !!p);
  if (usable.length === 0) return null;
  const best = found!.dead ? usable[0] : usable.reduce((a, b) => (b.year > a.year ? b : a));
  const { year, ...photo } = best;
  return photo;
}

let cacheRead: Promise<void> | null = null;
function readCache(): Promise<void> {
  cacheRead ??= AsyncStorage.getItem(CACHE_KEY)
    .then((raw) => {
      const saved: Record<string, ArtistPhoto> = raw ? JSON.parse(raw) : {};
      const fresh = Object.entries(saved).filter(([, p]) => p?.url && Date.now() - p.at < CACHE_MS);
      useArtistPhotos.setState((s) => ({ photos: { ...Object.fromEntries(fresh), ...s.photos } }));
    })
    .catch(() => {});
  return cacheRead;
}

function writeCache() {
  const found = Object.entries(useArtistPhotos.getState().photos)
    .filter((e): e is [string, ArtistPhoto] => !!e[1])
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, CACHE_SIZE);
  AsyncStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(found))).catch(() => {});
}

const inFlight = new Set<string>();

/** Looks up photos for these Apple artist ids; they appear in the store as they arrive. Never throws. */
export async function loadArtistPhotos(ids: string[]): Promise<void> {
  await readCache();
  const known = useArtistPhotos.getState().photos;
  const wanted = [...new Set(ids)].filter((id) => /^\d+$/.test(id) && !(id in known) && !inFlight.has(id));
  if (wanted.length === 0) return;
  wanted.forEach((id) => inFlight.add(id));
  try {
    const files = await findFiles(wanted);
    const names = [...new Set([...files.values()].flatMap((f) => f.files))];
    const batches: string[][] = [];
    for (let i = 0; i < names.length; i += TITLES_PER_REQUEST) batches.push(names.slice(i, i + TITLES_PER_REQUEST));
    const details = new Map((await Promise.all(batches.map(describeFiles))).flatMap((m) => [...m]));
    const found: Record<string, ArtistPhoto | null> = {};
    for (const id of wanted) found[id] = pickPhoto(files.get(id), details);
    useArtistPhotos.setState((s) => ({ photos: { ...s.photos, ...found } }));
    writeCache();
  } catch (e) {
    // Not remembered, so the next search tries again.
    console.log('[artistPhotos] lookup failed', (e as Error)?.message ?? e);
  } finally {
    wanted.forEach((id) => inFlight.delete(id));
  }
}
