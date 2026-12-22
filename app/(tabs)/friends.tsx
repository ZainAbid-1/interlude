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
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassCard } from '../../components/GlassCard';
import { AlbumCollageBackground } from '../../components/AlbumCollageBackground';
import { PlayerAvatar } from '../../components/PlayerAvatar';
import { Colors, Spacing, BorderRadius } from '../../constants/theme';
import { notify, confirm } from '../../store/noticeStore';
import { offerPushNotifications } from '../../services/push';
import { supabase } from '../../lib/supabase';
import { useAuthStore } from '../../store/authStore';
import {
  Friend,
  Player,
  Relation,
  listFriends,
  removeFriend,
  respondFriendRequest,
  searchPlayers,
  sendFriendRequest,
} from '../../services/friends';

// Measured in Inter-Bold 14: "Head to head" + icon + padding needs ~136px at
// normal text size; Play fills the rest but should stay at least 96px wide.
// Both must fit inside screen padding (24 x 2) and card padding (20 x 2).
const ACTION_BUTTON_MIN = 136;
const PLAY_MIN = 96;
const ACTION_GAP = 8;

let channelCount = 0;

export default function FriendsScreen() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const actionRowWidth = windowWidth - Spacing.containerPadding * 2 - 20 * 2;
  const stackActions =
    actionRowWidth < ACTION_BUTTON_MIN * Math.min(Math.max(fontScale, 1), 1.3) + ACTION_GAP + PLAY_MIN;
  const profile = useAuthStore((s) => s.profile);
  const me = profile?.id;

  const [friends, setFriends] = useState<Friend[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Player[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  /** Searching your own friends: null = closed. */
  const [friendQuery, setFriendQuery] = useState<string | null>(null);

  /** Player ids with an action in flight (disables their buttons). */
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const res = await listFriends();
    if (res.error) setListError(res.error);
    else {
      setListError(null);
      setFriends(res.data ?? []);
    }
    setLoading(false);
  }, []);

  // Fresh list whenever the tab is opened.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Live: requests sent to me, and my requests being accepted.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (!supabase || !me) return;
    const ch = supabase
      // A name of its own per mount: reusing a name that is still open throws,
      // and an error here closes the whole app.
      .channel(`friends:${me}:${++channelCount}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'friendships', filter: `addressee_id=eq.${me}` },
        () => loadRef.current()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'friendships', filter: `requester_id=eq.${me}` },
        () => loadRef.current()
      )
      .subscribe();
    return () => {
      supabase?.removeChannel(ch);
    };
  }, [me]);

  // Debounced player search.
  useEffect(() => {
    const q = query.trim().replace(/^@+/, '');
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await searchPlayers(q);
      if (cancelled) return;
      setSearching(false);
      if (res.error) {
        setSearchError(res.error);
        setResults([]);
      } else {
        setSearchError(null);
        setResults(res.data ?? []);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  /** Runs an action for a player, updating rows optimistically. */
  const act = async (
    player: Player,
    action: () => Promise<{ data?: Relation | null; error?: string }>,
    optimistic: Relation,
    done?: { title: string; offerPush?: boolean }
  ) => {
    setBusy((b) => new Set(b).add(player.id));
    const setRelation = (relation: Relation) => {
      setResults((rs) => rs.map((r) => (r.id === player.id ? { ...r, relation } : r)));
    };
    const before = player.relation;
    setRelation(optimistic);
    const res = await action();
    if (res.error) {
      setRelation(before);
      notify.error('Something went wrong', res.error, {
        action: { label: 'Try again', onPress: () => act(player, action, optimistic, done) },
      });
    } else {
      if (res.data) setRelation(res.data);
      if (done) notify.success(done.title, undefined, { avatar: { uri: player.avatar_url, name: nameOf(player) } });
      if (done?.offerPush) offerPushNotifications('friend');
    }
    await load();
    setBusy((b) => {
      const next = new Set(b);
      next.delete(player.id);
      return next;
    });
  };

  const add = (p: Player) =>
    act(p, () => sendFriendRequest(p.id), 'outgoing', { title: `Request sent to ${nameOf(p)}`, offerPush: true });
  const accept = (p: Player) =>
    act(p, () => respondFriendRequest(p.id, true), 'friend', {
      title: `You and ${nameOf(p)} are now friends`,
      offerPush: true,
    });
  const decline = (p: Player) => act(p, () => respondFriendRequest(p.id, false), 'none');
  const cancel = (p: Player) => act(p, () => removeFriend(p.id), 'none');
  const confirmRemove = (p: Player) =>
    confirm({
      title: `Remove ${nameOf(p)}?`,
      message: 'They will leave your friends list. Your match history stays.',
      confirmLabel: 'Remove friend',
      destructive: true,
      icon: 'person-remove-outline',
    }).then((ok) => {
      if (ok) act(p, () => removeFriend(p.id), 'none', { title: `Removed ${nameOf(p)}` });
    });

  const incoming = useMemo(() => friends.filter((f) => f.relation === 'incoming'), [friends]);
  const accepted = useMemo(() => friends.filter((f) => f.relation === 'friend'), [friends]);
  const outgoing = useMemo(() => friends.filter((f) => f.relation === 'outgoing'), [friends]);

  // One friend needs no search (and the button goes when there is none left).
  const canSearchFriends = accepted.length > 1;
  const friendText = canSearchFriends ? (friendQuery ?? '').trim().replace(/^@+/, '').toLowerCase() : '';
  const shownFriends = friendText
    ? accepted.filter((f) => `${f.display_name ?? ''}\n${f.username}`.toLowerCase().includes(friendText))
    : accepted;

  const searchActive = query.trim().replace(/^@+/, '').length >= 2;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <AlbumCollageBackground />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 100 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#ffffff" />
          }
        >
          {/* Header */}
          <Animated.View entering={FadeInDown.delay(100).duration(500)} style={styles.header}>
            <Text style={styles.headerTitle}>Friends</Text>
            {profile?.username ? (
              <Pressable onPress={() => router.push('/username?edit=1')} style={styles.meChip} hitSlop={6}>
                <Ionicons name="at" size={13} color="#ffffff" />
                <Text style={styles.meChipText}>{profile.username}</Text>
              </Pressable>
            ) : null}
          </Animated.View>

          {/* Search */}
          <Animated.View entering={FadeInDown.delay(200).duration(500)}>
            <GlassCard borderRadius={24} padding={20}>
              <View style={styles.findRow}>
                <View style={styles.findIcon}>
                  <Ionicons name="person-add" size={22} color="#0a0a0a" />
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.findTitle}>Add a friend</Text>
                  <Text style={styles.cardHint}>Then challenge them with one tap</Text>
                </View>
              </View>
              <View style={styles.searchRow}>
                <Ionicons name="search" size={18} color={Colors.textSubtle} />
                <TextInput
                  style={styles.searchInput}
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search username or name"
                  placeholderTextColor={Colors.textSubtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                />
                {query ? (
                  <Pressable onPress={() => setQuery('')} hitSlop={8}>
                    <Ionicons name="close-circle" size={18} color={Colors.textSubtle} />
                  </Pressable>
                ) : null}
              </View>

              {searchActive ? (
                <View style={styles.resultsBlock}>
                {searching && results.length === 0 ? (
                  <ActivityIndicator color="#ffffff" />
                ) : searchError ? (
                  <Text style={[styles.errorText, styles.noTopMargin]}>{searchError}</Text>
                ) : results.length === 0 ? (
                  <Text style={[styles.emptyText, styles.noTopMargin]}>No players found</Text>
                ) : (
                  <View style={styles.list}>
                    {results.map((p) => (
                      <PlayerRow key={p.id} player={p}>
                        <RelationButton
                          relation={p.relation}
                          busy={busy.has(p.id)}
                          onAdd={() => add(p)}
                          onAccept={() => accept(p)}
                          onCancel={() => cancel(p)}
                        />
                      </PlayerRow>
                    ))}
                  </View>
                )}
                </View>
              ) : null}
            </GlassCard>
          </Animated.View>

          {listError ? (
            <GlassCard borderRadius={24} padding={20}>
              <View style={styles.noticeRow}>
                <Ionicons name="alert-circle-outline" size={20} color={Colors.incorrect} />
                <Text style={styles.noticeText}>{listError}</Text>
              </View>
            </GlassCard>
          ) : null}

          {/* Incoming requests */}
          {incoming.length > 0 ? (
            <Animated.View entering={FadeInDown.duration(400)}>
              <GlassCard borderRadius={24} padding={20}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.cardTitle}>Requests</Text>
                  <View style={styles.countBadge}>
                    <Text style={styles.countBadgeText}>{incoming.length}</Text>
                  </View>
                </View>
                <View style={styles.list}>
                  {incoming.map((f) => (
                    <PlayerRow key={f.id} player={f}>
                      <View style={styles.rowActions}>
                        <Pressable
                          onPress={() => decline(f)}
                          disabled={busy.has(f.id)}
                          style={styles.iconButton}
                          hitSlop={6}
                        >
                          <Ionicons name="close" size={18} color={Colors.primary} />
                        </Pressable>
                        <PillButton label="Accept" onPress={() => accept(f)} busy={busy.has(f.id)} />
                      </View>
                    </PlayerRow>
                  ))}
                </View>
              </GlassCard>
            </Animated.View>
          ) : null}

          {/* Friends: one card each, like the record card on Home */}
          <Animated.View entering={FadeInDown.delay(300).duration(500)} style={styles.friendsBlock}>
            <View style={styles.listHeader}>
              <Text style={styles.listTitle} accessibilityRole="header">
                Your friends
              </Text>
              {accepted.length > 0 ? (
                <View style={styles.countTag}>
                  <Text style={styles.countTagText}>{accepted.length}</Text>
                </View>
              ) : null}
              {canSearchFriends && friendQuery === null ? (
                <Pressable
                  onPress={() => setFriendQuery('')}
                  hitSlop={6}
                  style={styles.friendSearchPress}
                  accessibilityRole="button"
                  accessibilityLabel="Search your friends"
                >
                  <View style={styles.friendSearchButton}>
                    <Ionicons name="search" size={20} color="#ffffff" />
                  </View>
                </Pressable>
              ) : null}
            </View>
            {canSearchFriends && friendQuery !== null ? (
              <View style={[styles.searchRow, styles.friendSearchRow]}>
                <Ionicons name="search" size={18} color={Colors.textSubtle} />
                <TextInput
                  style={styles.searchInput}
                  value={friendQuery}
                  onChangeText={setFriendQuery}
                  placeholder="Search your friends"
                  placeholderTextColor={Colors.textSubtle}
                  accessibilityLabel="Search your friends"
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                />
                <Pressable
                  onPress={() => setFriendQuery(null)}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Close friend search"
                >
                  <Ionicons name="close" size={20} color="#ffffff" />
                </Pressable>
              </View>
            ) : null}
            {loading ? (
              <ActivityIndicator color="#ffffff" style={styles.inlineSpinner} />
            ) : accepted.length === 0 ? (
              <GlassCard borderRadius={24} padding={20}>
                <View style={styles.emptyBlock}>
                  <Ionicons name="people-outline" size={32} color={Colors.textSubtle} />
                  <Text style={[styles.emptyText, styles.noTopMargin]}>
                    No friends yet. Search above to add someone you play with.
                  </Text>
                </View>
              </GlassCard>
            ) : shownFriends.length === 0 ? (
              <Text style={styles.emptyText}>None of your friends match &quot;{friendQuery?.trim()}&quot;</Text>
            ) : (
              shownFriends.map((f) => (
                <FriendCard
                  key={f.id}
                  friend={f}
                  busy={busy.has(f.id)}
                  stackActions={stackActions}
                  onRemove={() => confirmRemove(f)}
                />
              ))
            )}
          </Animated.View>

          {/* Sent requests */}
          {outgoing.length > 0 ? (
            <Animated.View entering={FadeInDown.duration(400)}>
              <GlassCard borderRadius={24} padding={20}>
                <Text style={[styles.cardTitle, styles.sentTitle]}>Sent</Text>
                <View style={styles.list}>
                  {outgoing.map((f) => (
                    <PlayerRow key={f.id} player={f} detail="Waiting for them to accept">
                      <PillButton label="Cancel" variant="muted" onPress={() => cancel(f)} busy={busy.has(f.id)} />
                    </PlayerRow>
                  ))}
                </View>
              </GlassCard>
            </Animated.View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

// ─── Pieces ─────────────────────────────────────────────────────────────

function nameOf(p: Player): string {
  return p.display_name || `@${p.username}`;
}

function FriendCard({
  friend: f,
  busy,
  stackActions,
  onRemove,
}: {
  friend: Friend;
  busy: boolean;
  stackActions: boolean;
  onRemove: () => void;
}) {
  const played = f.wins + f.losses + f.draws;
  const openHeadToHead = () => router.push(`/friend/${f.id}`);
  const lead = f.wins - f.losses;
  const leadText = lead > 0 ? 'You lead' : lead < 0 ? 'They lead' : 'Level';
  const leadStyle =
    lead > 0
      ? { backgroundColor: Colors.correctBg, borderColor: Colors.correct }
      : lead < 0
        ? { backgroundColor: Colors.incorrectBg, borderColor: Colors.incorrect }
        : { backgroundColor: 'rgba(255, 255, 255, 0.12)', borderColor: 'rgba(255, 255, 255, 0.4)' };
  const leadColor = lead > 0 ? Colors.correct : lead < 0 ? Colors.incorrect : '#ffffff';
  const matches = `${played} ${played === 1 ? 'match' : 'matches'}${
    f.draws ? `, ${f.draws} ${f.draws === 1 ? 'draw' : 'draws'}` : ''
  }`;

  return (
    <GlassCard borderRadius={24} padding={20} sheen>
      <View style={styles.friendTop}>
        <Pressable
          onPress={openHeadToHead}
          style={styles.flex1}
          accessibilityRole="button"
          accessibilityLabel={`${nameOf(f)}. ${
            played ? `${leadText}, ${f.wins} to ${f.losses}. ${matches}` : 'No matches yet'
          }. See head to head.`}
        >
          <View style={styles.friendTopInner}>
            <PlayerAvatar uri={f.avatar_url} name={f.display_name || f.username} size={48} />
            <View style={styles.rowText}>
              <Text style={styles.friendName}>{nameOf(f)}</Text>
              <Text style={styles.rowSub}>@{f.username}</Text>
            </View>
          </View>
        </Pressable>
        <Pressable
          onPress={onRemove}
          disabled={busy}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${nameOf(f)}`}
        >
          <View style={styles.moreButton}>
            <Ionicons name="ellipsis-horizontal" size={18} color={Colors.textSubtle} />
          </View>
        </Pressable>
      </View>

      {played > 0 ? (
        <View style={styles.rivalry}>
          <View style={styles.scoreRow}>
            <View>
              <Text style={styles.score}>
                {f.wins} - {f.losses}
              </Text>
              <Text style={styles.scoreHint}>{matches}</Text>
            </View>
            <View style={[styles.leadTag, leadStyle]}>
              <Text style={[styles.leadTagText, { color: leadColor }]}>{leadText}</Text>
            </View>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.round((f.wins / played) * 100)}%` }]} />
          </View>
        </View>
      ) : (
        <Text style={styles.noMatches}>No matches yet. Who will win the first one?</Text>
      )}

      {/* On narrow screens / large text the buttons stack instead of cutting
          "Head to head" short. */}
      <View style={[styles.friendActions, stackActions && styles.friendActionsStacked]}>
        <View style={stackActions ? undefined : styles.flex1}>
          <WideButton
            label="Play"
            icon="play"
            primary
            onPress={() =>
              router.navigate({ pathname: '/create', params: { challenge: f.id, challengeName: nameOf(f) } })
            }
          />
        </View>
        <View style={stackActions ? undefined : styles.noShrink}>
          <WideButton label="Head to head" icon="stats-chart" onPress={openHeadToHead} />
        </View>
      </View>
    </GlassCard>
  );
}

function PlayerRow({
  player,
  detail,
  onPress,
  children,
}: {
  player: Player;
  detail?: string;
  /** Tapping the photo/name (e.g. open the head-to-head page). */
  onPress?: () => void;
  children?: React.ReactNode;
}) {
  const info = (
    <View style={styles.rowInfo}>
      <PlayerAvatar uri={player.avatar_url} name={player.display_name || player.username} size={44} />
      <View style={styles.rowText}>
        <Text style={styles.rowName}>
          {nameOf(player)}
        </Text>
        <Text style={styles.rowSub}>
          @{player.username}
          {detail ? `  ·  ${detail}` : ''}
        </Text>
      </View>
      {onPress ? <Ionicons name="chevron-forward" size={14} color={Colors.textMuted} /> : null}
    </View>
  );
  return (
    <View style={styles.row}>
      {onPress ? (
        <Pressable onPress={onPress} style={styles.rowInfoPress}>
          {info}
        </Pressable>
      ) : (
        info
      )}
      {children}
    </View>
  );
}

function PillButton({
  label,
  onPress,
  busy,
  variant = 'primary',
  icon,
}: {
  label: string;
  onPress?: () => void;
  busy?: boolean;
  variant?: 'primary' | 'muted';
  icon?: React.ComponentProps<typeof Ionicons>['name'];
}) {
  const primary = variant === 'primary';
  const [pressed, setPressed] = useState(false);
  // NativeWind's JSX interop drops function-style Pressable styles, so the
  // visuals live on an inner View (same pattern as Login/Settings).
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={busy || !onPress}
      hitSlop={6}
    >
      <View
        style={[
          styles.pill,
          primary ? styles.pillPrimary : styles.pillMuted,
          pressed && styles.pressed,
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={primary ? '#000000' : '#ffffff'} />
        ) : (
          <>
            {icon ? <Ionicons name={icon} size={14} color={primary ? '#000000' : '#ffffff'} /> : null}
            <Text style={[styles.pillText, primary ? styles.pillTextPrimary : styles.pillTextMuted]}>
              {label}
            </Text>
          </>
        )}
      </View>
    </Pressable>
  );
}

/** Full-width labelled button for the friend card's action bar. */
function WideButton({
  label,
  icon,
  onPress,
  primary,
}: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  primary?: boolean;
}) {
  const [pressed, setPressed] = useState(false);
  const color = primary ? '#000000' : '#ffffff';
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View
        style={[
          styles.wideButton,
          primary ? styles.pillPrimary : styles.pillMuted,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons name={icon} size={15} color={color} />
        <Text
          style={[styles.wideButtonText, { color }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          maxFontSizeMultiplier={1.3}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

function RelationButton({
  relation,
  busy,
  onAdd,
  onAccept,
  onCancel,
}: {
  relation: Relation;
  busy: boolean;
  onAdd: () => void;
  onAccept: () => void;
  onCancel: () => void;
}) {
  switch (relation) {
    case 'friend':
      return <PillButton label="Friends" variant="muted" icon="checkmark" busy={busy} />;
    case 'outgoing':
      return <PillButton label="Requested" variant="muted" onPress={onCancel} busy={busy} />;
    case 'incoming':
      return <PillButton label="Accept" onPress={onAccept} busy={busy} />;
    default:
      return <PillButton label="Add" icon="person-add" onPress={onAdd} busy={busy} />;
  }
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scrollContent: {
    padding: Spacing.containerPadding,
    gap: Spacing.md,
  },
  header: {
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: {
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
  meChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    maxWidth: '55%',
  },
  meChipText: {
    fontFamily: 'Inter-Bold',
    fontSize: 13,
    color: '#ffffff',
  },
  cardTitle: {
    fontFamily: 'Inter-Bold',
    fontSize: 16,
    color: Colors.primary,
  },
  cardHint: {
    fontFamily: 'Inter',
    fontSize: 13,
    lineHeight: 18,
    color: Colors.textSubtle,
  },
  // Same tile and lettering as "Create a Room" on Home.
  findRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.md },
  findIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
  },
  findTitle: { fontFamily: 'Inter-Bold', fontSize: 18, color: '#ffffff', marginBottom: 2 },
  friendsBlock: { gap: 12 },
  listHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginTop: 4 },
  friendSearchPress: { marginLeft: 'auto' },
  // The same round button as artist search on the leaderboard.
  friendSearchButton: {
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
  // It sits on the album covers, not on a card, so it needs a solid back.
  friendSearchRow: { backgroundColor: 'rgba(24, 24, 24, 0.94)', borderColor: 'rgba(255, 255, 255, 0.28)' },
  listTitle: { fontFamily: 'Inter-Bold', fontSize: 22, lineHeight: 28, color: '#ffffff' },
  countTag: {
    minWidth: 26,
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  countTagText: { fontFamily: 'Inter-Bold', fontSize: 13, lineHeight: 18, color: '#ffffff' },
  rivalry: { marginTop: 14 },
  scoreRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  score: { fontFamily: 'Inter-Bold', fontSize: 36, lineHeight: 43, letterSpacing: -1, color: '#ffffff' },
  scoreHint: { fontFamily: 'Inter', fontSize: 13, lineHeight: 18, color: Colors.textSubtle },
  leadTag: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  leadTagText: { fontFamily: 'Inter-Bold', fontSize: 14 },
  track: {
    height: 8,
    borderRadius: 4,
    marginTop: 12,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  fill: { height: '100%', borderRadius: 4, backgroundColor: '#ffffff' },
  noMatches: { fontFamily: 'Inter', fontSize: 14, lineHeight: 20, color: Colors.textSubtle, marginTop: 12 },
  sentTitle: {
    marginBottom: Spacing.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.md,
  },
  countBadge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    fontFamily: 'Inter-Bold',
    fontSize: 12,
    color: '#000000',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    paddingHorizontal: 14,
    minHeight: 46,
    paddingVertical: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontFamily: 'Inter',
    fontSize: 15,
    color: Colors.primary,
    padding: 0,
  },
  resultsBlock: {
    marginTop: Spacing.md,
  },
  noTopMargin: {
    marginTop: 0,
  },
  list: {
    gap: Spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 48,
  },
  friendTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  friendTopInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  noShrink: {
    flexShrink: 0,
  },
  friendActionsStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  friendName: {
    fontFamily: 'Inter-Bold',
    fontSize: 18,
    lineHeight: 23,
    color: Colors.primary,
  },
  friendActions: {
    marginTop: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  flex1: {
    flex: 1,
  },
  wideButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: BorderRadius.full,
  },
  wideButtonText: {
    fontFamily: 'Inter-Bold',
    fontSize: 14,
  },
  moreButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowInfoPress: {
    flex: 1,
    minWidth: 0,
  },
  rowInfo: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    fontFamily: 'Inter-Bold',
    fontSize: 15,
    color: Colors.primary,
  },
  rowSub: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.textSubtle,
    marginTop: 2,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 84,
    paddingHorizontal: 14,
    height: 34,
    borderRadius: BorderRadius.full,
  },
  pillPrimary: {
    backgroundColor: '#ffffff',
  },
  pillMuted: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  pillText: {
    fontFamily: 'Inter-Bold',
    fontSize: 13,
  },
  pillTextPrimary: {
    color: '#000000',
  },
  pillTextMuted: {
    color: '#ffffff',
  },
  pressed: {
    opacity: 0.8,
  },
  inlineSpinner: {
    marginTop: Spacing.md,
  },
  emptyBlock: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.md,
  },
  emptyText: {
    fontFamily: 'Inter',
    fontSize: 13,
    color: Colors.textSubtle,
    textAlign: 'center',
    marginTop: Spacing.md,
  },
  errorText: {
    fontFamily: 'Inter',
    fontSize: 13,
    color: Colors.incorrect,
    marginTop: Spacing.md,
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  noticeText: {
    flex: 1,
    fontFamily: 'Inter',
    fontSize: 13,
    color: Colors.primary,
  },
});
