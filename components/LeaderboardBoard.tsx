import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { PlayerAvatar } from './PlayerAvatar';
import { NamedArtistAvatar } from './ArtistAvatar';
import { Colors } from '../constants/theme';
import type { LeaderboardArtist, LeaderboardRow } from '../services/leaderboard';

/** What the board ranks by: best score with one artist, rating, or rating gained this week. */
export type BoardMode = 'artist' | 'rating' | 'week';

const MEDALS = [
  { solid: '#f4c95d', tint: 'rgba(244, 201, 93, 0.30)', edge: 'rgba(244, 201, 93, 0.55)' },
  { solid: '#d5dce6', tint: 'rgba(213, 220, 230, 0.20)', edge: 'rgba(213, 220, 230, 0.42)' },
  { solid: '#e2a071', tint: 'rgba(226, 160, 113, 0.22)', edge: 'rgba(226, 160, 113, 0.45)' },
];
const medalOf = (rank: number) => MEDALS[Math.min(Math.max(rank, 1), 3) - 1];

const PHOTO = 230;

const fmt = (n: number) => n.toLocaleString('en-US');
const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
const nameOf = (r: LeaderboardRow) => r.display_name || (r.username ? `@${r.username}` : 'Player');

const valueOf = (r: LeaderboardRow, mode: BoardMode) => (mode === 'week' ? (r.rating_change ?? 0) : r.score);
const valueText = (r: LeaderboardRow, mode: BoardMode) =>
  mode === 'week' ? signed(valueOf(r, mode)) : fmt(r.score);
const unitOf = (mode: BoardMode) => (mode === 'artist' ? 'best' : mode === 'week' ? 'this week' : 'rating');

function factsOf(r: LeaderboardRow, mode: BoardMode): string[] {
  if (mode === 'artist') {
    return [`${r.correct} right`, ...(r.avg_ms == null ? [] : [`${(r.avg_ms / 1000).toFixed(1)}s avg`])];
  }
  return [...(mode === 'week' ? [`Rating ${fmt(r.score)}`] : []), `${r.wins} of ${r.matches} won`];
}

/** "18 behind Bilal": how far you are from the player next to you. */
function chaseText(rows: LeaderboardRow[], mode: BoardMode): string | null {
  const i = rows.findIndex((r) => r.is_me);
  const rival = i > 0 ? rows[i - 1] : i === 0 ? rows[1] : undefined;
  if (!rival) return null;
  const gap = Math.abs(valueOf(rival, mode) - valueOf(rows[i], mode));
  if (gap === 0) return `Level with ${nameOf(rival)}`;
  return `${fmt(gap)} ${i > 0 ? 'behind' : 'ahead of'} ${nameOf(rival)}`;
}

/**
 * The ranking as a music chart: the leader in a spotlight, second and third in
 * their own tiles, everyone else in a list where your own row is white.
 */
export function LeaderboardBoard({
  rows,
  mode,
  artist,
}: {
  rows: LeaderboardRow[];
  mode: BoardMode;
  artist?: LeaderboardArtist | null;
}) {
  const chase = chaseText(rows, mode);
  const [first, ...others] = rows;
  const runnersUp = others.slice(0, 2);
  const rest = others.slice(2);

  return (
    <View style={styles.board}>
      <Leader row={first} mode={mode} artist={artist} chase={chase} />
      {runnersUp.length > 0 ? (
        <View style={styles.pair}>
          {runnersUp.map((r) => (
            <RunnerUp key={r.player_id} row={r} mode={mode} chase={chase} />
          ))}
        </View>
      ) : null}
      {rest.map((r, i) => {
        // The server adds your row after the top players when you are lower down.
        const before = i > 0 ? rest[i - 1] : runnersUp[1];
        const apart = r.is_me && r.rank > before.rank + 1 && i === rest.length - 1;
        return (
          <React.Fragment key={r.player_id}>
            {apart ? <Text style={styles.apart}>Your place</Text> : null}
            <ChartRow row={r} mode={mode} chase={chase} />
          </React.Fragment>
        );
      })}
    </View>
  );
}

function Leader({
  row,
  mode,
  artist,
  chase,
}: {
  row: LeaderboardRow;
  mode: BoardMode;
  artist?: LeaderboardArtist | null;
  chase: string | null;
}) {
  const medal = medalOf(row.rank);
  return (
    <Tap row={row} mode={mode} chase={chase}>
      <View style={[styles.leader, { borderColor: medal.edge }]}>
        {artist ? (
          <View style={styles.leaderPhoto}>
            <NamedArtistAvatar name={artist.artist_name} cover={artist.artist_image_url} size={PHOTO} radius={0} />
            <LinearGradient
              colors={['#1d1a14', 'rgba(29, 26, 20, 0.25)']}
              start={{ x: 0.02, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
            <LinearGradient
              colors={['rgba(29, 26, 20, 0)', '#1d1a14']}
              locations={[0.35, 1]}
              style={StyleSheet.absoluteFill}
            />
          </View>
        ) : (
          <Text style={[styles.leaderNumeral, { color: medal.solid }]} allowFontScaling={false}>
            {row.rank}
          </Text>
        )}
        <LinearGradient
          colors={[medal.tint, 'rgba(244, 201, 93, 0.04)']}
          start={{ x: 1, y: 0 }}
          end={{ x: 0.1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />

        <View style={styles.leaderTop}>
          <PlayerAvatar uri={row.avatar_url} name={nameOf(row)} size={56} ring={medal.solid} />
          <View style={[styles.crown, { backgroundColor: medal.solid }]}>
            <Ionicons name="trophy" size={13} color="#0a0a0a" />
            <Text style={styles.crownText}>Number 1</Text>
          </View>
        </View>

        <View>
          <View style={styles.nameLine}>
            <Text style={styles.leaderName}>{nameOf(row)}</Text>
            {row.is_me ? <YouTag /> : null}
          </View>
          {mode === 'rating' ? null : <Facts row={row} mode={mode} />}
          {row.is_me && chase ? <Text style={styles.chase}>{chase}</Text> : null}
          <View style={styles.scoreLine}>
            <View>
              <Text style={[styles.leaderScore, trendColor(row, mode)]}>{valueText(row, mode)}</Text>
              <Text style={styles.small}>{mode === 'rating' ? 'Rating' : mode === 'week' ? 'This week' : 'Best score'}</Text>
            </View>
            {mode === 'rating' ? <WeekTag change={row.rating_change ?? 0} /> : null}
          </View>
          {mode === 'rating' ? <WinBar wins={row.wins} matches={row.matches} /> : null}
        </View>
      </View>
    </Tap>
  );
}

/** The same weekly tag as on Home's record card. */
function WeekTag({ change }: { change: number }) {
  if (change === 0) return null;
  const color = change > 0 ? Colors.correct : Colors.incorrect;
  return (
    <View style={[styles.weekTag, { borderColor: color }]}>
      <Ionicons name={change > 0 ? 'trending-up' : 'trending-down'} size={18} color={color} />
      <Text style={[styles.weekTagText, { color }]}>{signed(change)} this week</Text>
    </View>
  );
}

function WinBar({ wins, matches }: { wins: number; matches: number }) {
  const rate = matches > 0 ? Math.round((wins / matches) * 100) : 0;
  return (
    <View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${rate}%` }]} />
      </View>
      <View style={styles.winRow}>
        <Text style={styles.winText}>
          Won {wins} of {matches}
        </Text>
        <Text style={styles.winText}>{rate}% wins</Text>
      </View>
    </View>
  );
}

function RunnerUp({ row, mode, chase }: { row: LeaderboardRow; mode: BoardMode; chase: string | null }) {
  const medal = medalOf(row.rank);
  return (
    <Tap row={row} mode={mode} chase={chase} style={styles.pairItem}>
      <View style={[styles.tile, { borderColor: medal.edge }]}>
        <LinearGradient colors={[medal.tint, 'rgba(0, 0, 0, 0)']} style={StyleSheet.absoluteFill} />
        <View style={styles.tileTop}>
          <PlayerAvatar uri={row.avatar_url} name={nameOf(row)} size={44} ring={medal.solid} />
          <Text style={[styles.tileRank, { color: medal.solid }]} allowFontScaling={false}>
            {row.rank}
          </Text>
        </View>
        <View style={styles.nameLine}>
          <Text style={styles.tileName}>{nameOf(row)}</Text>
          {row.is_me ? <YouTag /> : null}
        </View>
        <Facts row={row} mode={mode} chase={chase} />
        <View style={styles.tileFoot}>
          <Text style={[styles.tileScore, trendColor(row, mode)]}>{valueText(row, mode)}</Text>
          <Unit row={row} mode={mode} />
        </View>
      </View>
    </Tap>
  );
}

function ChartRow({ row, mode, chase }: { row: LeaderboardRow; mode: BoardMode; chase: string | null }) {
  const me = row.is_me;
  return (
    <Tap row={row} mode={mode} chase={chase}>
      <View style={[styles.row, me && styles.rowMe]}>
        <Text style={[styles.rowRank, me && styles.ink]}>{row.rank}</Text>
        <PlayerAvatar uri={row.avatar_url} name={nameOf(row)} size={40} dark={me} />
        <View style={styles.main}>
          <View style={styles.nameLine}>
            <Text style={[styles.rowName, me && styles.ink]}>{nameOf(row)}</Text>
            {me ? <YouTag dark /> : null}
          </View>
          <Facts row={row} mode={mode} chase={chase} dark={me} />
        </View>
        <View style={styles.right}>
          <Text style={[styles.rowScore, me && styles.ink, trendColor(row, mode, me)]}>{valueText(row, mode)}</Text>
          <Unit row={row} mode={mode} dark={me} />
        </View>
      </View>
    </Tap>
  );
}

/** Red and green that stay readable on black, and darker ones for your white row. */
const up = (dark?: boolean) => (dark ? '#15803d' : Colors.correct);
const down = (dark?: boolean) => (dark ? '#b91c1c' : Colors.incorrect);

function trendColor(row: LeaderboardRow, mode: BoardMode, dark?: boolean) {
  const change = row.rating_change ?? 0;
  if (mode !== 'week' || change === 0) return undefined;
  return { color: change > 0 ? up(dark) : down(dark) };
}

/** What the number is; on the rating board, also where it went this week. */
function Unit({ row, mode, dark }: { row: LeaderboardRow; mode: BoardMode; dark?: boolean }) {
  const change = mode === 'rating' ? (row.rating_change ?? 0) : 0;
  const color = change > 0 ? up(dark) : down(dark);
  return (
    <View style={styles.unit}>
      {change !== 0 ? (
        <>
          <Ionicons name={change > 0 ? 'caret-up' : 'caret-down'} size={12} color={color} />
          <Text style={[styles.unitChange, { color }]}>{Math.abs(change)}</Text>
        </>
      ) : null}
      <Text style={[styles.small, dark && styles.inkSoft]}>{change !== 0 ? 'this week' : unitOf(mode)}</Text>
    </View>
  );
}

/** Each fact is whole or moves to the next line, never cut with "...". */
function Facts({
  row,
  mode,
  chase,
  dark,
}: {
  row: LeaderboardRow;
  mode: BoardMode;
  chase?: string | null;
  dark?: boolean;
}) {
  const soft = [styles.small, dark && styles.inkSoft];
  return (
    <View>
      <View style={styles.facts}>
        {mode !== 'artist' && row.provisional ? (
          <View style={[styles.newTag, dark && styles.newTagDark]}>
            <Text style={[styles.newTagText, dark && styles.ink]}>New</Text>
          </View>
        ) : null}
        {factsOf(row, mode).map((f) => (
          <Text key={f} style={soft}>
            {f}
          </Text>
        ))}
      </View>
      {row.is_me && chase ? <Text style={[styles.chase, dark && styles.ink]}>{chase}</Text> : null}
    </View>
  );
}

function YouTag({ dark }: { dark?: boolean }) {
  return (
    <View style={[styles.you, dark && styles.youDark]}>
      <Text style={[styles.youText, dark && styles.youTextDark]}>You</Text>
    </View>
  );
}

/** Friends open their head to head; everyone else is just read out. */
function Tap({
  row,
  mode,
  chase,
  style,
  children,
}: {
  row: LeaderboardRow;
  mode: BoardMode;
  chase: string | null;
  style?: object;
  children: React.ReactNode;
}) {
  const label = [
    `Number ${row.rank}: ${row.is_me ? 'you' : nameOf(row)}`,
    `${valueText(row, mode)} ${unitOf(mode)}`,
    ...factsOf(row, mode),
    ...(row.is_me && chase ? [chase] : []),
  ].join('. ');
  if (!row.is_friend) {
    return (
      <View style={style} accessible accessibilityLabel={label}>
        {children}
      </View>
    );
  }
  return (
    <Pressable
      onPress={() => router.push(`/friend/${row.player_id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${label}. See head to head.`}
      style={style}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  board: { gap: 10 },
  main: { flex: 1, minWidth: 0 },
  right: { alignItems: 'flex-end', flexShrink: 0 },
  nameLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 2, marginTop: 3 },
  small: { fontFamily: 'Inter', fontSize: 12, lineHeight: 16, color: Colors.textSubtle },
  chase: { fontFamily: 'Inter-Bold', fontSize: 12, lineHeight: 16, color: '#ffffff', marginTop: 3 },
  unit: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  unitChange: { fontFamily: 'Inter-Bold', fontSize: 12, lineHeight: 16, marginRight: 3 },
  ink: { color: '#0a0a0a' },
  inkSoft: { color: '#4a4a4a' },

  leader: {
    minHeight: PHOTO,
    padding: 20,
    justifyContent: 'space-between',
    gap: 24,
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: '#1d1a14',
  },
  leaderPhoto: { position: 'absolute', top: 0, right: 0, width: PHOTO, height: PHOTO },
  leaderNumeral: {
    position: 'absolute',
    right: 20,
    top: 4,
    fontFamily: 'Inter-Bold',
    fontSize: 84,
    lineHeight: 104,
    letterSpacing: -3,
    opacity: 0.4,
  },
  leaderTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  crown: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingHorizontal: 11,
    borderRadius: 14,
    overflow: 'hidden',
  },
  crownText: { fontFamily: 'Inter-Bold', fontSize: 12, color: '#0a0a0a' },
  scoreLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 6,
  },
  weekTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    // Dark, not tinted: red and green stay readable on the gold.
    backgroundColor: 'rgba(10, 10, 10, 0.72)',
  },
  weekTagText: { fontFamily: 'Inter-Bold', fontSize: 14 },
  track: {
    height: 8,
    borderRadius: 4,
    marginTop: 14,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  fill: { height: '100%', borderRadius: 4, backgroundColor: '#ffffff' },
  winRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 8 },
  winText: { fontFamily: 'Inter-Bold', fontSize: 13, color: '#ffffff' },
  leaderName: { fontFamily: 'Inter-Bold', fontSize: 23, lineHeight: 29, color: '#ffffff', flexShrink: 1 },
  leaderScore: { fontFamily: 'Inter-Bold', fontSize: 42, lineHeight: 50, letterSpacing: -1, color: '#ffffff' },

  pair: { flexDirection: 'row', gap: 10 },
  pairItem: { flex: 1 },
  tile: {
    flexGrow: 1,
    padding: 16,
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: 'rgba(24, 24, 24, 0.94)',
  },
  tileTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  tileRank: { fontFamily: 'Inter-Bold', fontSize: 32, lineHeight: 40, letterSpacing: -1 },
  tileName: { fontFamily: 'Inter-Bold', fontSize: 16, lineHeight: 21, color: '#ffffff', flexShrink: 1 },
  tileFoot: { marginTop: 'auto', paddingTop: 8 },
  tileScore: { fontFamily: 'Inter-Bold', fontSize: 26, lineHeight: 33, letterSpacing: -0.5, color: '#ffffff' },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    backgroundColor: 'rgba(24, 24, 24, 0.9)',
  },
  rowMe: { backgroundColor: '#ffffff', borderColor: '#ffffff' },
  rowRank: {
    minWidth: 24,
    textAlign: 'center',
    fontFamily: 'Inter-Bold',
    fontSize: 17,
    lineHeight: 24,
    color: Colors.textSubtle,
  },
  rowName: { fontFamily: 'Inter-Bold', fontSize: 15, lineHeight: 20, color: '#ffffff', flexShrink: 1 },
  rowScore: { fontFamily: 'Inter-Bold', fontSize: 19, lineHeight: 25, color: '#ffffff' },
  apart: {
    fontFamily: 'Inter-Bold',
    fontSize: 13,
    color: Colors.textSubtle,
    textAlign: 'center',
    marginTop: 8,
  },

  you: { paddingHorizontal: 8, paddingVertical: 1, borderRadius: 9, overflow: 'hidden', backgroundColor: '#ffffff' },
  youDark: { backgroundColor: '#0a0a0a' },
  youText: { fontFamily: 'Inter-Bold', fontSize: 12, lineHeight: 16, color: '#0a0a0a' },
  youTextDark: { color: '#ffffff' },
  newTag: {
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.4)',
  },
  newTagDark: { borderColor: 'rgba(0, 0, 0, 0.5)' },
  newTagText: { fontFamily: 'Inter-Bold', fontSize: 12, lineHeight: 16, color: '#ffffff' },
});
