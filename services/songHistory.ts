import { supabase } from '../lib/supabase';

/** How many of the player's latest matches with an artist count as "recent". */
const HISTORY_MATCHES = 8;

/**
 * Song titles from this player's latest matches with an artist, one list per
 * match, newest first. Covers matches they hosted and joined. Lobbies that
 * never started don't count. Returns [] when unavailable: variety is a
 * nicety and must never stop a room from being made.
 */
export async function recentMatchSongs(artistId: string): Promise<string[][]> {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('rooms')
      .select('created_at, track_pools!inner(spotify_artist_id, track_pool_tracks(track_name))')
      .eq('track_pools.spotify_artist_id', artistId)
      .neq('status', 'waiting')
      .order('created_at', { ascending: false })
      .limit(HISTORY_MATCHES);
    if (error) {
      console.warn('[history]', error.message);
      return [];
    }
    return (data ?? []).map((room: any) => {
      const pool = Array.isArray(room.track_pools) ? room.track_pools[0] : room.track_pools;
      return ((pool?.track_pool_tracks ?? []) as { track_name: string }[]).map((t) => t.track_name);
    });
  } catch {
    return [];
  }
}
