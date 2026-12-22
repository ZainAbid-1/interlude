import React, { useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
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
  const change = me?.rating_change ?? 0;

  return (
    <GlassCard borderRadius={24} padding={20}>
      {me ? (
        <>
          <Text style={styles.label}>Your record</Text>
          <View style={styles.numbers}>
            <Stat value={String(me.matches)} label="played" />
            <Stat value={String(me.wins)} label="won" />
            <Stat
              value={String(me.score)}
              label={change === 0 ? 'rating' : `rating\n${change > 0 ? '+' : ''}${change} this week`}
              wide
            />
          </View>
        </>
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
              <Text style={styles.rowHint}>{recordLine(rival)}</Text>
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

function Stat({ value, label, wide }: { value: string; label: string; wide?: boolean }) {
  return (
    <View style={{ flex: wide ? 1.7 : 1 }} accessible accessibilityLabel={`${value} ${label}`}>
      <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.rowHint}>{label}</Text>
    </View>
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
  label: { fontFamily: 'Inter-Bold', fontSize: 14, color: Colors.primary, marginBottom: 10 },
  numbers: { flexDirection: 'row', gap: Spacing.md },
  value: { fontFamily: 'Inter-Bold', fontSize: 26, lineHeight: 32, color: '#ffffff' },
  divider: { height: 1, backgroundColor: 'rgba(255, 255, 255, 0.1)', marginVertical: Spacing.md },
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
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
});
