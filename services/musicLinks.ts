/**
 * Credits and "listen on" links for the songs in a match.
 *
 * Every revealed song links to where it can be streamed in full, and every
 * preview is credited to its source (Apple asks previews to be marked as
 * "courtesy of iTunes"). The link is a plain Apple Music search for the song
 * and artist, so it works for songs from any version of the app.
 */

export interface SongRef {
  track_name: string;
  /** 'deezer' only on rooms made by app versions before 2026-12. */
  preview_source?: 'itunes' | 'deezer' | string | null;
}

export function songLinks(song: SongRef, artistName: string) {
  const query = encodeURIComponent(`${song.track_name} ${artistName}`.trim());
  return {
    appleMusic: `https://music.apple.com/search?term=${query}`,
  };
}

/** Where the clip came from, shown under the song. */
export function previewCredit(song: SongRef): string {
  return song.preview_source === 'deezer' ? 'Preview from Deezer' : 'Preview courtesy of iTunes';
}

/** Shown once wherever songs appear: Interlude is not affiliated with anyone. */
export const NOT_AFFILIATED =
  'Interlude is an independent fan-made game and is not affiliated with, endorsed or sponsored by any artist, record label or Apple. Song info, album covers and previews courtesy of iTunes. All music belongs to its owners.';

export const CONTACT_EMAIL = 'Zainabid7272@gmail.com';
export const PRIVACY_POLICY_URL = 'https://github.com/ZainAbid-1/interlude/blob/main/docs/privacy-policy.md';
export const ACCOUNT_DELETION_URL = 'https://github.com/ZainAbid-1/interlude/blob/main/docs/delete-account.md';
