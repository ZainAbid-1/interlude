import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  Share,
  TextInput,
  ActivityIndicator,
  Keyboard,
  Linking,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { AlbumCollageBackground } from '../components/AlbumCollageBackground';
import { ArtistAvatar } from '../components/ArtistAvatar';
import { PageHeader } from '../components/PageHeader';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { searchArtists } from '../services/catalog';
import type { Artist } from '../services/catalog';
import { loadArtistPhotos, useArtistPhotos } from '../services/artistPhotos';
import { listFriends, Friend } from '../services/friends';
import { listLeaderboardArtists } from '../services/leaderboard';
import { dropDeadRoom } from '../services/openRoom';
import { offerPushNotifications } from '../services/push';
import { useInviteStore } from '../store/inviteStore';
import { useRoomStore } from '../store/roomStore';
import { notify } from '../store/noticeStore';
import { goHome } from '../lib/nav';
import { Colors, Spacing, BorderRadius } from '../constants/theme';

/** Friends shown before "Show all" in the invite list. */
const FRIENDS_PREVIEW = 4;
/** Artist names offered before anything is typed. */
const SUGGESTIONS = 8;

/**
 * Create a Room: pick an artist, then invite an opponent. While picking, the
 * page is only the search; once picked, only the artist and the invites.
 * Opened with ?challenge=<friend id> it challenges that friend right away.
 */
export default function CreateRoomScreen() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  // The Challenge button needs ~104px; next to it a name gets too little room
  // on narrow phones or with large text, and breaks mid-word.
  const stackFriendRows = windowWidth - 2 * Spacing.containerPadding - 24 - 42 - 24 - 104 < 130 * Math.max(1, fontScale);

  // A room you made is still open (e.g. you left the lobby, or a friend
  // declined): come back to it, artist and code together.
  const [chosenArtist, setChosenArtist] = useState<Artist | null>(() => {
    const r = useRoomStore.getState();
    return r.roomCode && r.isHost ? r.artist : null;
  });
  const params = useLocalSearchParams<{ challenge?: string; challengeName?: string }>();
  const [pendingChallenge, setPendingChallenge] = useState<{ id: string; name: string } | null>(() =>
    params.challenge ? { id: params.challenge, name: params.challengeName || 'your friend' } : null
  );
  const [searchActive, setSearchActive] = useState(!chosenArtist || !!params.challenge);
  const [artistQuery, setArtistQuery] = useState('');
  const [artistMatches, setArtistMatches] = useState<Artist[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [friendsToInvite, setFriendsToInvite] = useState<Friend[]>([]);
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [showAllFriends, setShowAllFriends] = useState(false);

  const roomCode = useRoomStore((s) => s.roomCode);
  const creatingRoom = useRoomStore((s) => s.creatingRoom);
  const createRoom = useRoomStore((s) => s.createRoom);
  const resetRoom = useRoomStore((s) => s.resetRoom);

  const picking = searchActive || !chosenArtist;

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      dropDeadRoom();
      listFriends().then((res) => {
        if (!res.error) setFriendsToInvite((res.data ?? []).filter((f) => f.relation === 'friend'));
      });
    }, [])
  );

  // Something to tap before typing: artists you play most, then popular ones.
  useEffect(() => {
    listLeaderboardArtists('all').then((res) => {
      const sorted = [...(res.data ?? [])].sort((a, b) => b.my_matches - a.my_matches || b.matches - a.matches);
      setSuggestions(sorted.slice(0, SUGGESTIONS).map((a) => a.artist_name));
    });
    if (chosenArtist) void loadArtistPhotos([chosenArtist.id]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android draws edge to edge, so the keyboard covers the page instead of
  // shrinking it: leave room for it below the results.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) =>
      setKeyboardHeight(e.endCoordinates.height)
    );
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setKeyboardHeight(0)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // The room ended or expired: back to picking. Ignore the brief reset while
  // a new room is being built for a new artist.
  const prevRoomCode = useRef(roomCode);
  useEffect(() => {
    const had = prevRoomCode.current;
    prevRoomCode.current = roomCode;
    if (had && !roomCode && !useRoomStore.getState().creatingRoom) {
      setChosenArtist(null);
      setSearchActive(true);
      setCopied(false);
    }
  }, [roomCode]);

  // A room still being built when you left the page is ready now: show it
  // with its artist rather than leaving a live code out of sight.
  const roomArtist = useRoomStore((s) => (s.isHost ? s.artist : null));
  useEffect(() => {
    if (roomCode && roomArtist && !chosenArtist) {
      setChosenArtist(roomArtist);
      setSearchActive(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomCode, roomArtist]);

  // Debounced artist search
  useEffect(() => {
    const query = artistQuery.trim();
    if (!query) {
      setArtistMatches([]);
      setSearching(false);
      setSearchFailed(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      let results: Artist[] = [];
      let failed = false;
      try {
        results = await searchArtists(query, 8);
      } catch {
        failed = true;
      }
      if (!cancelled) {
        setArtistMatches(results);
        setSearchFailed(failed);
        setSearching(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [artistQuery]);

  // Read from the store, not from this render: right after picking an artist
  // the page's own values are still the ones from before the room existed.
  const ensureRoom = async (): Promise<boolean> => {
    const room = useRoomStore.getState();
    if (room.roomCode) return true;
    if (!chosenArtist || room.creatingRoom) return false;
    const res = await createRoom(chosenArtist);
    if (res.error === 'superseded') return false;
    if (!res.ok) {
      notify.error("Couldn't set up the room", res.error ?? 'Check your connection and try again.', {
        action: { label: 'Try again', onPress: () => ensureRoom() },
      });
      return false;
    }
    return true;
  };

  const selectArtist = async (artist: Artist) => {
    Keyboard.dismiss();
    setChosenArtist(artist);
    setSearchActive(false);
    setArtistQuery('');
    setArtistMatches([]);
    // Always: also drops a list still being built for the previous pick.
    resetRoom();
    const res = await createRoom(artist);
    if (res.error === 'superseded') return;
    if (!res.ok) {
      notify.error("Couldn't set up the room", res.error ?? 'Check your connection and try again.', {
        action: { label: 'Try again', onPress: () => selectArtist(artist) },
      });
      return;
    }
    await sendPendingChallenge();
  };

  /** Came here from a friend's "Play" button: challenge them right away. */
  const sendPendingChallenge = async () => {
    if (!pendingChallenge || !mounted.current) return;
    const target = pendingChallenge;
    setPendingChallenge(null);
    await challengeFriend(target);
  };

  const keepArtist = () => {
    Keyboard.dismiss();
    setSearchActive(false);
    setArtistQuery('');
    void sendPendingChallenge();
  };

  // Into the lobby: the match starts the second the guest joins.
  const goToLobby = async () => {
    if (await ensureRoom()) router.push('/game');
  };

  const challengeFriend = async (friend: { id: string; name: string }) => {
    const ok = await ensureRoom();
    const { roomId, artist } = useRoomStore.getState();
    // Left the page while the room was being set up: don't pull them back.
    if (!ok || !roomId || !mounted.current) return;
    setInvitingId(friend.id);
    let res = await useInviteStore.getState().invite(friend, roomId);
    if (res.error && /no longer open/i.test(res.error) && artist) {
      // The room was already used (e.g. a rematch): make a fresh one with the
      // same artist and challenge again, instead of showing an error.
      resetRoom();
      const made = await createRoom(artist);
      const freshId = useRoomStore.getState().roomId;
      res = made.ok && freshId
        ? await useInviteStore.getState().invite(friend, freshId)
        : { error: made.error ?? "Couldn't set up a new room" };
    }
    setInvitingId(null);
    if (res.error && /BUSY/.test(res.error)) {
      notify.info(`${friend.name} is in a match right now`, 'Try again when their match ends.', {
        icon: 'hourglass-outline',
      });
      return;
    }
    if (res.error && /expired/i.test(res.error)) {
      resetRoom();
      notify.info('Your room expired', 'Pick an artist again to make a new one.', { icon: 'time-outline' });
      return;
    }
    if (res.error) {
      notify.error(`Couldn't challenge ${friend.name}`, res.error, {
        action: { label: 'Try again', onPress: () => challengeFriend(friend) },
      });
      return;
    }
    // A good moment to offer notifications: they just challenged someone.
    offerPushNotifications('challenge');
    // Into the lobby: the match starts the moment they tap Join.
    if (mounted.current) router.push('/game');
  };

  const handleShareInvite = async () => {
    const ok = await ensureRoom();
    if (!ok) return;
    try {
      await Share.share({
        message: `Join my Interlude room! Code: ${useRoomStore.getState().roomCode}\n\nOpen Interlude, tap "Join a Room" and enter the code.`,
        title: 'Join my Interlude game!',
      });
    } catch (e) {
      // Silently handle
    }
  };

  const handleCopyLink = async () => {
    const ok = await ensureRoom();
    if (!ok) return;
    await Clipboard.setStringAsync(useRoomStore.getState().roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <AlbumCollageBackground />

      <View style={styles.top}>
        <PageHeader title={picking ? 'Pick an artist' : 'Invite your opponent'} />

        {pendingChallenge ? (
          <View style={styles.challengeBanner}>
            <Ionicons name="flash" size={16} color="#000000" />
            <Text style={styles.challengeBannerText}>
              Challenging {pendingChallenge.name}. Pick an artist to send it.
            </Text>
            <Pressable onPress={() => setPendingChallenge(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel challenge">
              <Ionicons name="close" size={18} color="#000000" />
            </Pressable>
          </View>
        ) : null}

        {picking ? (
          <View style={styles.searchRow}>
            <Ionicons name="search" size={18} color={Colors.textSubtle} />
            <TextInput
              style={styles.searchInput}
              value={artistQuery}
              onChangeText={setArtistQuery}
              placeholder="Search any artist"
              placeholderTextColor={Colors.textSubtle}
              accessibilityLabel="Search any artist"
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="search"
            />
            {artistQuery.length > 0 ? (
              <Pressable onPress={() => setArtistQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
                <Ionicons name="close-circle" size={18} color={Colors.textSubtle} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Spacing.lg + (picking ? insets.bottom + keyboardHeight : 0) },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {picking ? (
          <>
            {artistQuery.trim().length === 0 ? (
              <>
                <Text style={styles.searchStatus}>The match uses 10 songs by the artist you pick.</Text>
                {suggestions.length > 0 ? (
                  <>
                    <Text style={styles.suggestLabel}>Played on Interlude</Text>
                    <View style={styles.chips}>
                      {suggestions.map((name) => (
                        <Pressable key={name} onPress={() => setArtistQuery(name)} accessibilityRole="button" accessibilityLabel={`Search ${name}`}>
                          <View style={styles.chip}>
                            <Text style={styles.chipText}>{name}</Text>
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  </>
                ) : null}
              </>
            ) : artistMatches.length > 0 ? (
              <View style={[styles.resultList, searching && styles.resultsStale]}>
                {artistMatches.map((artist) => {
                  const active = chosenArtist?.id === artist.id;
                  return (
                    <Pressable
                      key={artist.id}
                      onPress={() => selectArtist(artist)}
                      accessibilityRole="button"
                      accessibilityLabel={artist.genre ? `${artist.name}, ${artist.genre}` : artist.name}
                    >
                      <View style={[styles.resultRow, active && styles.resultRowActive]}>
                        <ArtistAvatar artist={artist} size={56} />
                        <View style={styles.resultText}>
                          <Text style={styles.resultName}>{artist.name}</Text>
                          {artist.genre ? (
                            <Text style={styles.resultGenre} numberOfLines={1}>
                              {artist.genre}
                            </Text>
                          ) : null}
                        </View>
                        <Ionicons
                          name={active ? 'checkmark-circle' : 'chevron-forward'}
                          size={18}
                          color={active ? '#ffffff' : Colors.textSubtle}
                        />
                      </View>
                    </Pressable>
                  );
                })}
                <PhotoCredits artists={artistMatches} />
              </View>
            ) : (
              <Text style={styles.searchStatus} accessibilityLiveRegion="polite">
                {searching
                  ? 'Searching...'
                  : searchFailed
                    ? "Couldn't reach Apple Music. Try again in a moment."
                    : 'No artists found. Try another spelling.'}
              </Text>
            )}

            {chosenArtist ? (
              <Pressable onPress={keepArtist} hitSlop={6} accessibilityRole="button">
                <Text style={styles.linkButton}>Keep {chosenArtist.name}</Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <>
            <View style={[styles.stepBody, styles.artistCard]}>
              <View style={styles.artistCardTop}>
                <ArtistAvatar artist={chosenArtist} size={72} />
                <View style={styles.artistCardText}>
                  <Text style={styles.artistCardLabel}>Playing with</Text>
                  <Text style={styles.artistCardName}>{chosenArtist.name}</Text>
                  <View style={styles.artistStatus}>
                    {creatingRoom ? (
                      <>
                        <ActivityIndicator size="small" color="#e6e6e6" />
                        <Text style={styles.artistStatusText}>Building your 10-song list...</Text>
                      </>
                    ) : roomCode ? (
                      <>
                        <Ionicons name="checkmark-circle" size={14} color={Colors.correct} />
                        <Text style={styles.artistStatusText}>Your room is ready</Text>
                      </>
                    ) : null}
                  </View>
                </View>
              </View>
              <PhotoCredits artists={[chosenArtist]} inCard />
              <Pressable onPress={() => setSearchActive(true)} accessibilityRole="button" accessibilityLabel="Change artist">
                <View style={styles.changeArtist}>
                  <Ionicons name="swap-horizontal" size={15} color="#ffffff" />
                  <Text style={styles.changeArtistText}>Change artist</Text>
                </View>
              </Pressable>
            </View>

            <View style={!roomCode && styles.stepLocked} pointerEvents={roomCode ? 'auto' : 'none'}>
                {friendsToInvite.length > 0 ? (
                  <>
                    <Text style={styles.subLabel}>Challenge a friend</Text>
                    <Text style={styles.subHint}>They get a pop-up and join with one tap.</Text>
                    <View style={styles.friendList}>
                      {(showAllFriends ? friendsToInvite : friendsToInvite.slice(0, FRIENDS_PREVIEW)).map((f, i) => {
                        const fullName = f.display_name || `@${f.username}`;
                        const busy = invitingId === f.id;
                        const disabled = !roomCode || creatingRoom || invitingId !== null;
                        return (
                          <View key={f.id} style={[styles.friendRow, stackFriendRows && styles.friendRowStacked, i > 0 && styles.friendRowDivider]}>
                            <View style={styles.friendWho}>
                            <PlayerAvatar uri={f.avatar_url} name={fullName} size={42} />
                            <View style={styles.friendText}>
                              <Text style={styles.friendName}>
                                {fullName}
                              </Text>
                              <Text style={styles.friendSub}>
                                @{f.username}
                                {f.wins + f.losses + f.draws > 0 ? `  ·  ${f.wins}-${f.losses}${f.draws ? `-${f.draws}` : ''}` : ''}
                              </Text>
                            </View>
                            </View>
                            <Pressable
                              disabled={disabled}
                              onPress={() => challengeFriend({ id: f.id, name: fullName })}
                              accessibilityRole="button"
                              accessibilityLabel={`Challenge ${fullName}`}
                            >
                              <View style={[styles.challengeButton, disabled && !busy && styles.challengeButtonMuted]}>
                                {busy ? (
                                  <ActivityIndicator size="small" color="#000000" />
                                ) : (
                                  <>
                                    <Ionicons name="flash" size={13} color="#000000" />
                                    <Text style={styles.challengeButtonText}>Challenge</Text>
                                  </>
                                )}
                              </View>
                            </Pressable>
                          </View>
                        );
                      })}
                    </View>
                    {friendsToInvite.length > FRIENDS_PREVIEW ? (
                      <Pressable onPress={() => setShowAllFriends((v) => !v)} hitSlop={6}>
                        <Text style={styles.linkButton}>
                          {showAllFriends ? 'Show fewer' : `Show all ${friendsToInvite.length} friends`}
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                ) : (
                  <Pressable onPress={() => goHome('/(tabs)/friends')}>
                    <View style={styles.noFriends}>
                      <Ionicons name="person-add-outline" size={18} color="#ffffff" />
                      <Text style={styles.noFriendsText}>
                        Add friends to challenge them with one tap
                      </Text>
                      <Ionicons name="chevron-forward" size={16} color={Colors.textSubtle} />
                    </View>
                  </Pressable>
                )}

                {/* Or share a code */}
                <View style={styles.orRow}>
                  <View style={styles.orLine} />
                  <Text style={styles.orText}>or share a room code</Text>
                  <View style={styles.orLine} />
                </View>

                <View style={styles.codeBox}>
                  <Text
                    style={roomCode ? styles.codeText : styles.codePlaceholder}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    allowFontScaling={false}
                  >
                    {roomCode || '------'}
                  </Text>
                  <View style={styles.codeActions}>
                    <Pressable onPress={handleCopyLink} disabled={!roomCode} accessibilityLabel="Copy room code">
                      <View style={styles.codeAction}>
                        <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color="#ffffff" />
                        <Text style={styles.codeActionText}>{copied ? 'Copied' : 'Copy'}</Text>
                      </View>
                    </Pressable>
                    <Pressable onPress={handleShareInvite} disabled={!roomCode} accessibilityLabel="Share room code">
                      <View style={styles.codeAction}>
                        <Ionicons name="share-outline" size={16} color="#ffffff" />
                        <Text style={styles.codeActionText}>Share</Text>
                      </View>
                    </Pressable>
                  </View>
                </View>
            </View>
          </>
        )}
      </ScrollView>

      {/* Always in reach, however long the friends list is */}
      {picking ? null : (
        <View style={[styles.footer, { paddingBottom: insets.bottom + Spacing.md }]}>
          <Pressable onPress={goToLobby} disabled={creatingRoom} accessibilityRole="button" accessibilityState={{ disabled: creatingRoom }}>
            <View style={[styles.startButton, creatingRoom && styles.startButtonDisabled]}>
              {creatingRoom ? (
                <ActivityIndicator size="small" color="#000000" />
              ) : (
                <>
                  <Text style={styles.startButtonText}>Go to lobby</Text>
                  <Ionicons name="arrow-forward" size={18} color="#000000" />
                </>
              )}
            </View>
          </Pressable>
          <Text style={styles.startHint}>The match starts as soon as your opponent joins.</Text>
        </View>
      )}
    </View>
  );
}

/** Photographer and licence of each photo on screen, as the licences ask. */
function PhotoCredits({ artists, inCard }: { artists: Artist[]; inCard?: boolean }) {
  const photos = useArtistPhotos((s) => s.photos);
  const [open, setOpen] = useState(false);
  const shown = artists.filter((a) => photos[a.id]);
  if (shown.length === 0) return null;
  const expanded = open || !!inCard;
  return (
    <View style={inCard ? styles.creditsInCard : styles.credits}>
      {inCard ? null : (
        <Pressable onPress={() => setOpen((v) => !v)} hitSlop={8} accessibilityRole="button" accessibilityState={{ expanded }}>
          <Text style={styles.creditText}>
            Photos from Wikimedia Commons. {open ? 'Hide credits' : 'See credits'}
          </Text>
        </Pressable>
      )}
      {expanded
        ? shown.map((a) => {
            const p = photos[a.id]!;
            return (
              <Pressable key={a.id} onPress={() => Linking.openURL(p.page).catch(() => {})} hitSlop={4} accessibilityRole="link">
                <Text style={styles.creditText}>
                  {inCard ? 'Photo' : a.name}: {p.author}, {p.license}, cropped
                </Text>
              </Pressable>
            );
          })
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0a0a0a' },
  top: { paddingHorizontal: Spacing.containerPadding, paddingTop: Spacing.md, paddingBottom: Spacing.md, gap: Spacing.md },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: Spacing.containerPadding },
  footer: {
    paddingHorizontal: Spacing.containerPadding,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    backgroundColor: 'rgba(10, 10, 10, 0.92)',
  },
  suggestLabel: { fontFamily: 'Inter-Bold', fontSize: 14, color: Colors.primary, marginTop: Spacing.lg, marginBottom: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: 'rgba(40, 40, 40, 0.8)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  chipText: { fontFamily: 'Inter-Bold', fontSize: 14, color: '#ffffff' },
  resultsStale: { opacity: 0.5 },
  resultGenre: { fontFamily: 'Inter', fontSize: 13, lineHeight: 18, color: Colors.textSubtle, marginTop: 1 },
  credits: { padding: 8, gap: 6 },
  creditsInCard: { paddingHorizontal: 14, paddingBottom: 12 },
  creditText: { fontFamily: 'Inter', fontSize: 11, lineHeight: 16, color: Colors.textSubtle },

  stepBody: { marginBottom: Spacing.lg },
  stepLocked: { opacity: 0.4 },

  // Step 1: search
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 14,
    height: 48,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Inter',
    fontSize: 15,
    color: Colors.primary,
    padding: 0,
  },
  // Solid enough to read names over the album covers behind the page.
  resultList: {
    gap: 2,
    padding: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(18, 18, 18, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  resultRowActive: { backgroundColor: 'rgba(255, 255, 255, 0.1)' },
  resultText: { flex: 1, minWidth: 0 },
  resultName: {
    fontFamily: 'Inter-Bold',
    fontSize: 15,
    lineHeight: 20,
    color: Colors.primary,
  },
  searchStatus: {
    fontFamily: 'Inter',
    fontSize: 14,
    lineHeight: 20,
    color: Colors.onSurfaceVariant,
    textAlign: 'center',
  },
  linkButton: {
    fontFamily: 'Inter-Bold',
    fontSize: 13,
    color: Colors.textSubtle,
    textAlign: 'center',
    textDecorationLine: 'underline',
    marginTop: 12,
  },

  // Step 1: chosen artist
  artistCard: {
    backgroundColor: 'rgba(30, 30, 30, 0.9)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
  },
  artistCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
  },
  artistCardText: { flex: 1, minWidth: 0 },
  artistCardLabel: {
    fontFamily: 'Inter-Bold',
    fontSize: 11,
    color: Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
  },
  artistCardName: {
    fontFamily: 'Inter-Bold',
    fontSize: 20,
    lineHeight: 25,
    color: Colors.primary,
    marginTop: 2,
  },
  artistStatus: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  artistStatusText: { fontFamily: 'Inter', fontSize: 12, color: Colors.textSubtle, flexShrink: 1 },
  changeArtist: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
  },
  changeArtistText: { fontFamily: 'Inter-Bold', fontSize: 14, color: '#ffffff' },

  // Step 2: friends
  challengeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
  },
  challengeBannerText: {
    flex: 1,
    fontFamily: 'Inter-Bold',
    fontSize: 13,
    color: '#000000',
  },
  subLabel: { fontFamily: 'Inter-Bold', fontSize: 14, color: Colors.primary },
  subHint: { fontFamily: 'Inter', fontSize: 12, color: Colors.onSurfaceVariant, marginTop: 2, marginBottom: 8 },
  friendList: {
    borderRadius: 16,
    backgroundColor: 'rgba(24, 24, 24, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  friendRowDivider: { borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.07)' },
  friendRowStacked: { flexDirection: 'column', alignItems: 'stretch' },
  // Grows beside the button, or sits on its own line above it when stacked.
  friendWho: { flexGrow: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  friendText: { flex: 1, minWidth: 0 },
  friendName: { fontFamily: 'Inter-Bold', fontSize: 15, color: '#ffffff' },
  friendSub: { fontFamily: 'Inter', fontSize: 12, color: Colors.textMuted, marginTop: 2 },
  challengeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 36,
    minWidth: 104,
    paddingHorizontal: 14,
    borderRadius: BorderRadius.full,
    backgroundColor: '#ffffff',
  },
  challengeButtonMuted: { opacity: 0.45 },
  challengeButtonText: { fontFamily: 'Inter-Bold', fontSize: 13, color: '#000000' },
  noFriends: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  noFriendsText: { flex: 1, fontFamily: 'Inter-Bold', fontSize: 13, color: '#ffffff' },

  // Step 2: code
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 16 },
  orLine: { flex: 1, height: 1, backgroundColor: 'rgba(255, 255, 255, 0.12)' },
  orText: { fontFamily: 'Inter', fontSize: 12, color: Colors.onSurfaceVariant },
  codeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 16,
    paddingRight: 8,
    height: 60,
    borderRadius: 16,
    backgroundColor: 'rgba(30, 30, 30, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  codeText: {
    flex: 1,
    fontFamily: 'Inter-Bold',
    fontSize: 24,
    letterSpacing: 5,
    color: '#ffffff',
  },
  codePlaceholder: {
    flex: 1,
    fontFamily: 'Inter-Bold',
    fontSize: 24,
    letterSpacing: 5,
    color: 'rgba(255, 255, 255, 0.25)',
  },
  codeActions: { flexDirection: 'row', gap: 6 },
  codeAction: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 56,
    height: 46,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    gap: 2,
  },
  codeActionText: { fontFamily: 'Inter-Bold', fontSize: 10, color: '#ffffff' },

  // Main action
  startButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 54,
    backgroundColor: '#ffffff',
    borderRadius: BorderRadius.full,
  },
  startButtonText: {
    fontFamily: 'Inter-Bold',
    fontSize: 16,
    color: '#000000',
  },
  startButtonDisabled: {
    opacity: 0.35,
  },
  startHint: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 8,
  },
});
