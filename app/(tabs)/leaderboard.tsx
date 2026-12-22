import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlbumCollageBackground } from '../../components/AlbumCollageBackground';
import { BoardMode, LeaderboardBoard } from '../../components/LeaderboardBoard';
import { NamedArtistAvatar } from '../../components/ArtistAvatar';
import { PhotoCredits } from '../../components/PhotoCredits';
import { Colors, Spacing, BorderRadius } from '../../constants/theme';
import {
  LeaderboardArtist,
  LeaderboardRow,
  Period,
  Scope,
  getLeaderboard,
  listLeaderboardArtists,
} from '../../services/leaderboard';
import { useArtistsByName } from '../../services/artistsByName';

const fmt = (n: number) => n.toLocaleString('en-US');

export default function LeaderboardScreen() {
  const insets = useSafeAreaInsets();

  const [scope, setScope] = useState<Scope>('global');
  // Home shows your place among friends, so tapping it asks for that board.
  // `at` changes on every tap, so it also works the second time.
  const asked = useLocalSearchParams<{ scope?: string; at?: string }>();
  useEffect(() => {
    if (asked.scope === 'friends') setScope('friends');
  }, [asked.scope, asked.at]);
  const [period, setPeriod] = useState<Period>('all');
  // The chosen artist itself (not looked up from the chip list), so the
  // headings never fall back to "All artists" while showing an artist board.
  const [selected, setSelected] = useState<LeaderboardArtist | null>(null);
  const artistKey = selected?.artist_key ?? null;

  // Chips are always the all-time list: switching the period only changes
  // the board, never which artists you can pick.
  const [artists, setArtists] = useState<LeaderboardArtist[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<LeaderboardArtist[] | null>(null);

  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Replies for an old selection are dropped (fast chip tapping).
  const boardReq = useRef(0);
  const searchReq = useRef(0);

  const loadArtists = useCallback(async () => {
    const res = await listLeaderboardArtists('all');
    if (res.data) setArtists(res.data);
  }, []);

  const loadBoard = useCallback(async () => {
    const id = ++boardReq.current;
    setError(null);
    const res = await getLeaderboard(artistKey, scope, period);
    if (id !== boardReq.current) return;
    if (res.error) {
      setError(/permission denied/i.test(res.error) ? 'Sign in to see the leaderboard.' : res.error);
      setRows([]);
    } else {
      setRows(res.data ?? []);
    }
    setLoading(false);
  }, [artistKey, scope, period]);

  useEffect(() => {
    setLoading(true);
    loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    loadArtists();
  }, [loadArtists]);

  // Fresh numbers when coming back from a match.
  useFocusEffect(
    useCallback(() => {
      loadArtists();
      loadBoard();
    }, [loadArtists, loadBoard])
  );

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    const id = ++searchReq.current;
    const t = setTimeout(async () => {
      const res = await listLeaderboardArtists('all', q);
      if (id === searchReq.current) setSearchResults(res.data ?? []);
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadArtists(), loadBoard()]);
    setRefreshing(false);
  }, [loadArtists, loadBoard]);

  const pickArtist = (a: LeaderboardArtist | null) => {
    setSelected(a);
    setSearchOpen(false);
    setQuery('');
  };

  // The artists you know best come first. A searched artist that isn't in
  // the usual list stays visible as a tile.
  const tiles: LeaderboardArtist[] = [
    ...(selected && !artists.some((x) => x.artist_key === selected.artist_key) ? [selected] : []),
    ...[...artists].sort((a, b) => (b.my_best ?? -1) - (a.my_best ?? -1)),
  ];
  // Pictures for every artist on screen; found by name, as that is all the
  // leaderboard has for older matches.
  const artistNames = useMemo(
    () => [...(searchResults ?? []), ...(selected ? [selected] : []), ...artists].map((a) => a.artist_name),
    [searchResults, selected, artists]
  );
  const pictured = useArtistsByName(artistNames);

  const mode: BoardMode = selected ? 'artist' : period === 'week' ? 'week' : 'rating';
  const nobody = rows.length === 0 || (scope === 'friends' && rows.every((r) => r.is_me));

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <AlbumCollageBackground />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#ffffff" />}
      >
        <Animated.View entering={FadeInDown.delay(100).duration(500)} style={styles.header}>
          <Text style={styles.headerTitle} numberOfLines={1} adjustsFontSizeToFit>
            Leaderboard
          </Text>
          {searchOpen ? null : (
            <Pressable
              onPress={() => setSearchOpen(true)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Search artists"
            >
              <View style={styles.searchButton}>
                <Ionicons name="search" size={20} color="#ffffff" />
              </View>
            </Pressable>
          )}
        </Animated.View>

        {/* Who and when, on one line (two if the text is enlarged) */}
        <Animated.View entering={FadeInDown.delay(150).duration(500)} style={styles.controls}>
          <View style={styles.scopes}>
            <ScopeTab label="Global" active={scope === 'global'} onPress={() => setScope('global')} />
            <ScopeTab label="Friends" active={scope === 'friends'} onPress={() => setScope('friends')} />
          </View>
          <PeriodSwitch value={period} onChange={setPeriod} />
        </Animated.View>

        {/* Artist picker */}
        <Animated.View entering={FadeInDown.delay(200).duration(500)}>
          {searchOpen ? (
            <View>
              <View style={styles.searchBox}>
                <Ionicons name="search" size={16} color={Colors.textSubtle} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search an artist"
                  placeholderTextColor={Colors.textMuted}
                  style={styles.searchInput}
                  autoFocus
                  autoCorrect={false}
                  returnKeyType="search"
                />
                <Pressable
                  onPress={() => {
                    setSearchOpen(false);
                    setQuery('');
                  }}
                  hitSlop={8}
                  accessibilityLabel="Close search"
                >
                  <Ionicons name="close" size={18} color="#ffffff" />
                </Pressable>
              </View>
              {searchResults ? (
                <View style={styles.searchResults}>
                  {searchResults.length === 0 ? (
                    <Text style={styles.mutedText}>No finished matches with that artist yet.</Text>
                  ) : (
                    searchResults.map((a) => (
                      <Pressable key={a.artist_key} onPress={() => pickArtist(a)}>
                        <View style={styles.searchRow}>
                          <NamedArtistAvatar name={a.artist_name} cover={a.artist_image_url} size={32} />
                          <Text style={styles.searchRowName}>
                            {a.artist_name}
                          </Text>
                          <Text style={styles.mutedText}>
                            {a.matches} {a.matches === 1 ? 'match' : 'matches'}
                          </Text>
                        </View>
                      </Pressable>
                    ))
                  )}
                </View>
              ) : null}
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.tilesScroll}
              contentContainerStyle={styles.tiles}
            >
              <ArtistTile label="All artists" icon="musical-notes" active={!selected} onPress={() => pickArtist(null)} />
              {tiles.map((a) => (
                <ArtistTile
                  key={a.artist_key}
                  label={a.artist_name}
                  artist={a}
                  active={artistKey === a.artist_key}
                  onPress={() => pickArtist(a)}
                />
              ))}
            </ScrollView>
          )}
        </Animated.View>

        {/* Board */}
        <Animated.View entering={FadeInDown.delay(250).duration(500)} style={styles.boardBlock}>
          <View>
            <Text style={styles.boardTitle} accessibilityRole="header">
              {selected ? selected.artist_name : period === 'week' ? 'Climbing this week' : 'Top rated'}
            </Text>
            <Text style={styles.boardSub}>
              {selected
                ? `Best score in one match  ·  ${fmt(selected.matches)} ${selected.matches === 1 ? 'match' : 'matches'} played`
                : period === 'week'
                  ? 'Rating won or lost in the last 7 days'
                  : 'Start at 1,000. Beat stronger players to climb.'}
            </Text>
          </View>

          {loading ? (
            <ActivityIndicator color="#ffffff" style={styles.loading} />
          ) : error ? (
            <Text style={styles.emptyText}>{error}</Text>
          ) : (
            <>
              {rows.length > 0 ? <LeaderboardBoard rows={rows} mode={mode} artist={selected} /> : null}
              {nobody ? (
                <View style={styles.emptyBlock}>
                  <Text style={styles.emptyText}>{emptyText(scope, period, selected?.artist_name)}</Text>
                  {scope === 'friends' ? (
                    <Pressable onPress={() => router.navigate('/friends')} accessibilityRole="button">
                      <View style={styles.emptyButton}>
                        <Text style={styles.emptyButtonText}>Challenge a friend</Text>
                      </View>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <>
                  {selected && !rows.some((r) => r.is_me) ? (
                    <Text style={styles.emptyText}>
                      You haven&apos;t finished a {selected.artist_name} match
                      {period === 'week' ? ' in the last 7 days' : ''} yet.
                    </Text>
                  ) : null}
                  {rows.some((r) => r.is_friend) ? (
                    <Text style={styles.hint}>Tap a friend to see your head to head</Text>
                  ) : null}
                </>
              )}
            </>
          )}
        </Animated.View>

        <PhotoCredits artists={pictured} />
      </ScrollView>
    </View>
  );
}

function emptyText(scope: Scope, period: Period, artist?: string) {
  const when = period === 'week' ? ' in the last 7 days' : '';
  if (scope === 'friends') {
    return artist
      ? `None of your friends has finished a ${artist} match${when}.`
      : `No finished matches with friends${when}.`;
  }
  return artist ? `No finished ${artist} matches${when} yet.` : `No finished matches${when} yet.`;
}

function ScopeTab({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <View style={[styles.scope, active && styles.scopeActive]}>
        <Text style={[styles.scopeText, active && styles.scopeTextActive]}>{label}</Text>
      </View>
    </Pressable>
  );
}

function PeriodSwitch({ value, onChange }: { value: Period; onChange: (v: Period) => void }) {
  const options: { value: Period; label: string }[] = [
    { value: 'all', label: 'All time' },
    { value: 'week', label: '7 days' },
  ];
  return (
    <View style={styles.periods}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            hitSlop={{ top: 8, bottom: 8 }}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <View style={[styles.period, active && styles.periodActive]}>
              <Text style={[styles.periodText, active && styles.periodTextActive]}>{o.label}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function ArtistTile({
  label,
  artist,
  icon,
  active = false,
  onPress,
}: {
  label: string;
  artist?: LeaderboardArtist;
  icon?: keyof typeof Ionicons.glyphMap;
  active?: boolean;
  onPress: () => void;
}) {
  const best = artist?.my_best;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={best != null ? `${label}. Your best ${fmt(best)}` : label}
    >
      <View style={styles.tile}>
        <View style={[styles.tileRing, active && styles.tileRingActive]}>
          {artist ? (
            <NamedArtistAvatar name={artist.artist_name} cover={artist.artist_image_url} size={TILE} />
          ) : (
            <View style={[styles.tileIcon, active && styles.tileIconActive]}>
              <Ionicons name={icon} size={26} color={active ? '#0a0a0a' : '#ffffff'} />
            </View>
          )}
        </View>
        <Text style={[styles.tileText, active && styles.tileTextActive]}>{label}</Text>
        {best != null ? <Text style={styles.tileBest}>Best {fmt(best)}</Text> : null}
      </View>
    </Pressable>
  );
}

const TILE = 64;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background },
  scrollContent: { padding: Spacing.containerPadding, gap: Spacing.md },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 44,
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
  },
  searchButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(24, 24, 24, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  headerTitle: {
    flexShrink: 1,
    fontFamily: 'Antonio',
    fontSize: 40,
    lineHeight: 44,
    color: '#ffffff',
    letterSpacing: 3,
    textTransform: 'uppercase',
    textShadowColor: 'rgba(0, 0, 0, 0.95)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  scopes: { flexDirection: 'row', gap: 18 },
  scope: { paddingBottom: 4, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  scopeActive: { borderBottomColor: '#ffffff' },
  scopeText: { fontFamily: 'Inter-Bold', fontSize: 18, lineHeight: 24, color: Colors.textMuted },
  scopeTextActive: { color: '#ffffff' },
  periods: {
    flexDirection: 'row',
    padding: 3,
    // Half the height, not 9999: some Android renderers ignore a huge radius.
    borderRadius: 19,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    backgroundColor: 'rgba(20, 20, 20, 0.85)',
  },
  // Android draws a background that appears later without its round corners,
  // so there is always one, and the corners are clipped as well.
  period: {
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 15,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  periodActive: { backgroundColor: '#ffffff' },
  periodText: { fontFamily: 'Inter-Bold', fontSize: 12, color: '#ffffff' },
  periodTextActive: { color: '#0a0a0a' },
  // Runs to both screen edges, so it reads as something to swipe.
  tilesScroll: { marginHorizontal: -Spacing.containerPadding },
  tiles: { gap: 10, paddingHorizontal: Spacing.containerPadding - 5 },
  tile: { width: 80, alignItems: 'center' },
  tileRing: { padding: 3, borderRadius: 21, borderWidth: 2, borderColor: 'transparent', marginBottom: 5 },
  tileRingActive: { borderColor: '#ffffff' },
  tileIcon: {
    width: TILE,
    height: TILE,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2a2a2a',
  },
  tileIconActive: { backgroundColor: '#ffffff' },
  tileText: { fontFamily: 'Inter-Bold', fontSize: 12, lineHeight: 16, color: Colors.textSubtle, textAlign: 'center' },
  tileTextActive: { color: '#ffffff' },
  tileBest: { fontFamily: 'Inter', fontSize: 12, lineHeight: 16, color: Colors.textSubtle },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    height: 44,
    paddingHorizontal: 14,
    borderRadius: BorderRadius.full,
    backgroundColor: 'rgba(20, 20, 20, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  searchInput: { flex: 1, fontFamily: 'Inter', fontSize: 15, color: '#ffffff', paddingVertical: 0 },
  searchResults: {
    marginTop: Spacing.sm,
    padding: Spacing.sm,
    gap: 2,
    borderRadius: 20,
    backgroundColor: 'rgba(20, 20, 20, 0.9)',
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  searchRowName: { flex: 1, fontFamily: 'Inter-Bold', fontSize: 14, color: '#ffffff' },
  boardBlock: { gap: 14, marginTop: 4 },
  boardTitle: { fontFamily: 'Inter-Bold', fontSize: 22, lineHeight: 28, color: '#ffffff' },
  boardSub: { fontFamily: 'Inter', fontSize: 13, lineHeight: 18, color: Colors.textSubtle, marginTop: 2 },
  // Roughly the leader's card, so switching boards doesn't make the page jump.
  loading: { minHeight: 230 },
  mutedText: { fontFamily: 'Inter', fontSize: 12, color: Colors.textMuted },
  hint: { fontFamily: 'Inter', fontSize: 12, color: Colors.textSubtle, textAlign: 'center' },
  emptyBlock: { alignItems: 'center', gap: 14, paddingVertical: 8 },
  emptyText: { fontFamily: 'Inter', fontSize: 14, lineHeight: 20, color: Colors.textSubtle, textAlign: 'center' },
  emptyButton: {
    minHeight: 46,
    justifyContent: 'center',
    paddingHorizontal: 24,
    borderRadius: 23,
    backgroundColor: '#ffffff',
  },
  emptyButtonText: { fontFamily: 'Inter-Bold', fontSize: 14, color: '#0a0a0a' },
});
