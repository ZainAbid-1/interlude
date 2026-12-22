import React, { useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { GlassCard } from './GlassCard';
import { PlayerAvatar } from './PlayerAvatar';
import { openHowToPlay } from './HowToPlaySheet';
import { listFriends, Friend } from '../services/friends';
import { getLeaderboard, LeaderboardRow } from '../services/leaderboard';
import { Colors, Spacing } from '../constants/theme';

const games = (f: Friend) => f.wins + f.losses + f.draws;

function recordLine(f: Friend) {
  if (games(f) === 0) return 'No matches yet';
  if (f.wins === f.losses) return `Level at ${f.wins}-${f.losses}`;
  return f.wins > f.losses ? `You lead ${f.wins}-${f.losses}` : `They lead ${f.losses}-${f.wins}`;
}

const leadColor = (f: Friend) =>
  f.wins > f.losses ? Colors.correct : f.losses > f.wins ? Colors.incorrect : Colors.textSubtle;

/**
 * The card under Create and Join: your record and the friend you play most.
 * New players get the way in instead (how to play, add friends).
 */
export function HomeStats() {
  const [me, setMe] = useState<LeaderboardRow | null>(null);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Fresh after every match. If a refresh fails, the last numbers stay.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      Promise.all([getLeaderboard(null, 'friends', 'all'), listFriends()]).then(([board, list]) => {
        if (!active) return;
        if (!board.error) setMe(board.data?.find((r) => r.is_me) ?? null);
        if (!list.error) setFriends((list.data ?? []).filter((f) => f.relation === 'friend'));
        // Never tell someone they have no matches because the phone is offline.
        if (!board.error && !list.error) setLoaded(true);
      });
      return () => {
        active = false;
      };
    }, [])
  );

  if (!loaded) return null;

  const rival = [...friends].sort((a, b) => games(b) - games(a))[0];

  return (
    <GlassCard borderRadius={24} padding={20}>
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(255, 255, 255, 0.12)', 'rgba(255, 255, 255, 0)']}
        style={styles.sheen}
      />
      {me ? (
        <Record me={me} />
      ) : (
        <LinkRow
          icon="help-circle-outline"
          title="New here?"
          text="See how a match works in three steps"
          onPress={openHowToPlay}
        />
      )}

      <View style={styles.divider} />

      {rival ? (
        <Pressable
          onPress={() => router.navigate(`/friend/${rival.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`${rival.display_name || rival.username}. ${recordLine(rival)}. See head to head.`}
        >
          <View style={styles.row}>
            <PlayerAvatar uri={rival.avatar_url} name={rival.display_name || rival.username} size={44} />
            <View style={styles.rowText}>
              <Text style={styles.rowHint}>{games(rival) > 0 ? 'Top rival' : 'Play your friend'}</Text>
              <Text style={styles.rowTitle}>{rival.display_name || `@${rival.username}`}</Text>
              <Text style={[styles.rowHint, styles.rivalRecord, { color: leadColor(rival) }]}>{recordLine(rival)}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={Colors.textSubtle} />
          </View>
        </Pressable>
      ) : (
        <LinkRow
          icon="person-add-outline"
          title="Add a friend"
          text="Then challenge them with one tap"
          onPress={() => router.navigate('/friends')}
        />
      )}
    </GlassCard>
  );
}

/** Rating first, then how the week went and how many matches were won. */
function Record({ me }: { me: LeaderboardRow }) {
  const change = me.rating_change ?? 0;
  const up = change > 0;
  const winRate = me.matches > 0 ? Math.round((me.wins / me.matches) * 100) : 0;
  const week = change === 0 ? '' : `${up ? 'Up' : 'Down'} ${Math.abs(change)} this week. `;
  return (
    <Pressable
      onPress={() => router.navigate('/leaderboard')}
      accessibilityRole="button"
      accessibilityLabel={
        `Your record. Rating ${me.score}. ${week}` +
        `Won ${me.wins} of ${me.matches}. ${me.total > 1 ? `Number ${me.rank} of ${me.total} among friends. ` : ''}See the leaderboard.`
      }
    >
      <View style={styles.header}>
        <Text style={styles.label}>Your record</Text>
        {me.total > 1 ? (
          <View style={styles.place}>
            <Ionicons name="trophy" size={13} color={Colors.primary} />
            <Text style={styles.placeText}>
              #{me.rank} among friends
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.ratingRow}>
        <View>
          <Text style={styles.rating}>{me.score.toLocaleString('en-US')}</Text>
          <Text style={styles.rowHint}>Rating</Text>
        </View>
        {change !== 0 ? (
          <View
            style={[
              styles.change,
              up
                ? { backgroundColor: Colors.correctBg, borderColor: Colors.correct }
                : { backgroundColor: Colors.incorrectBg, borderColor: Colors.incorrect },
            ]}
          >
            <Ionicons
              name={up ? 'trending-up' : 'trending-down'}
              size={18}
              color={up ? Colors.correct : Colors.incorrect}
            />
            <Text style={[styles.changeText, { color: up ? Colors.correct : Colors.incorrect }]}>
              {up ? '+' : '-'}
              {Math.abs(change)} this week
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${winRate}%` }]} />
      </View>
      <View style={styles.winRow}>
        <Text style={styles.winText}>
          Won {me.wins} of {me.matches}
        </Text>
        <Text style={styles.winText}>{winRate}% wins</Text>
      </View>
    </Pressable>
  );
}

function LinkRow({
  icon,
  title,
  text,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  text: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <View style={styles.row}>
        <View style={styles.icon}>
          <Ionicons name={icon} size={22} color="#ffffff" />
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>{title}</Text>
          <Text style={styles.rowHint}>{text}</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={Colors.textSubtle} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The card's padding, undone: light falls on the whole top edge.
  sheen: { position: 'absolute', top: -20, left: -20, right: -20, height: 150 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: { fontFamily: 'Inter-Bold', fontSize: 16, color: Colors.primary },
  place: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  placeText: { fontFamily: 'Inter-Bold', fontSize: 12, color: Colors.primary },
  ratingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 10,
  },
  rating: { fontFamily: 'Inter-Bold', fontSize: 42, lineHeight: 48, letterSpacing: -1, color: '#ffffff' },
  change: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
  },
  changeText: { fontFamily: 'Inter-Bold', fontSize: 14 },
  track: {
    height: 8,
    borderRadius: 4,
    marginTop: 14,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  fill: { height: '100%', borderRadius: 4, backgroundColor: Colors.primary },
  winRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 8 },
  winText: { fontFamily: 'Inter-Bold', fontSize: 13, color: Colors.onSurface },
  rivalRecord: { fontFamily: 'Inter-Bold' },
  divider: { height: 1, backgroundColor: 'rgba(255, 255, 255, 0.16)', marginVertical: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontFamily: 'Inter-Bold', fontSize: 16, lineHeight: 21, color: '#ffffff' },
  rowHint: { fontFamily: 'Inter', fontSize: 13, lineHeight: 18, color: Colors.textSubtle },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
});
