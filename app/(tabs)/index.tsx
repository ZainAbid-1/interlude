import React, { useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  Image,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { WORDMARK_TEXT, wordmarkFontSize } from '../../constants/wordmark';
import { useGameStore } from '../../store/gameStore';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { confirm } from '../../store/noticeStore';
import { offerPushNotifications } from '../../services/push';
import { offerRejoin } from '../../services/rejoin';
import { showHowToPlayOnce } from '../../components/HowToPlaySheet';
import { dropDeadRoom } from '../../services/openRoom';

import { HomeStats } from '../../components/HomeStats';
import { GlassCard } from '../../components/GlassCard';
import { AlbumCollageBackground } from '../../components/AlbumCollageBackground';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { useAuthStore } from '../../store/authStore';
import { useRoomStore } from '../../store/roomStore';
import { Colors, Spacing, BorderRadius } from '../../constants/theme';

// The wordmark shares its row with the profile pill (140 max + 8 margin).
// If the full pill would squeeze the logo under 40px, the pill shows only
// the avatar (10 + 22 + 10 + border + 8 margin) and the logo gets the room.
const LOGO_MAX = 48;
const LOGO_SPACING = 2;
const PILL_FULL = 148;
const PILL_COMPACT = 52;
function logoLayout(windowWidth: number) {
  const inner = windowWidth - Spacing.containerPadding * 2;
  const withFull = wordmarkFontSize(inner - PILL_FULL, LOGO_SPACING, LOGO_MAX);
  if (withFull >= 40) return { size: withFull, compactPill: false };
  return { size: wordmarkFontSize(inner - PILL_COMPACT, LOGO_SPACING, LOGO_MAX), compactPill: true };
}

const WARM_GOLD = '#ffffff';

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const logo = logoLayout(windowWidth);
  // Home is a tab, so it keeps its scroll position: always reopen at the top.
  const scrollRef = useRef<ScrollView>(null);
  useFocusEffect(
    useCallback(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }, [])
  );

  // A room you made that is still open (you left the lobby, or a friend
  // declined): the Create card says so and leads back to it.
  const openRoom = useRoomStore((s) => (s.isHost && s.artist ? s.roomCode : ''));
  const openRoomArtist = useRoomStore((s) => s.artist?.name);

  useFocusEffect(
    useCallback(() => {
      dropDeadRoom();
      void offerRejoin()
        // First time on this phone: explain the game before anything else.
        .then(() => showHowToPlayOnce())
        .then(() => {
          // First launch after sign-in: ask for notifications up front, since
          // challenges reach friends through them. Asked at most once a week.
          if (useAuthStore.getState().session) void offerPushNotifications('welcome');
        });
    }, [])
  );

  // Back on Home after leaving a room we only joined (Android back skips the
  // lobby's ✕): that room was the host's, so let it go.
  useFocusEffect(
    useCallback(() => {
      const r = useRoomStore.getState();
      if (r.roomCode && !r.isHost && !r.joiningRoom && !useGameStore.getState().roomId) {
        r.resetRoom();
      }
    }, [])
  );

  // Dev-only smoke check: confirms the client reaches Supabase.
  useEffect(() => {
    if (!__DEV__) return;
    if (!isSupabaseConfigured || !supabase) {
      console.warn(
        '[supabase] not configured — set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in .env'
      );
      return;
    }
    (async () => {
      try {
        const { error } = await supabase
          .from('track_pools')
          .select('id', { count: 'exact', head: true });
        console.log(
          error
            ? `[supabase] error: ${error.message}`
            : '[supabase] connected OK'
        );
      } catch (e) {
        console.log('[supabase] request failed:', (e as Error)?.message ?? e);
      }
    })();
  }, []);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* Album collage background */}
      <AlbumCollageBackground />

        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: insets.bottom + 100 },
          ]}
          showsVerticalScrollIndicator={false}
        >
        {/* Header */}
        <Animated.View
          entering={FadeInDown.delay(100).duration(600)}
          style={styles.header}
        >
          <View style={styles.logoRow}>
            <Text
              style={[styles.logoText, { fontSize: logo.size, lineHeight: Math.round(logo.size * 1.1) }]}
              numberOfLines={1}
              allowFontScaling={false}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
            >
              {WORDMARK_TEXT}
            </Text>
            <AuthPill compact={logo.compactPill} />
          </View>
          <Text style={styles.subtitle}>
            Choose an artist. Challenge your friend. Guess the track.
          </Text>
        </Animated.View>

        {/* Create Room */}
        <Animated.View entering={FadeInDown.delay(350).duration(600)}>
          <Pressable onPress={() => router.navigate('/create')} accessibilityRole="button">
            <GlassCard borderRadius={24} padding={0}>
              <View style={styles.actionCard}>
                <View style={styles.actionCardLeft}>
                  <View style={[styles.actionIcon, styles.actionIconMain]}>
                    <MaterialCommunityIcons
                      name="plus"
                      size={28}
                      color={Colors.background}
                    />
                  </View>
                  <View style={styles.actionTextContainer}>
                    <Text style={styles.actionTitle}>Create a Room</Text>
                    <Text style={styles.actionDesc}>
                      {openRoom
                        ? `Room ${openRoom} is open${openRoomArtist ? ` with ${openRoomArtist}` : ''}`
                        : 'Pick an artist, then challenge a friend'}
                    </Text>
                  </View>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={20}
                  color={Colors.textSubtle}
                />
              </View>
            </GlassCard>
          </Pressable>
        </Animated.View>

        {/* Join Room */}
        <Animated.View entering={FadeInDown.delay(450).duration(600)}>
          <Pressable onPress={() => router.navigate('/join')} accessibilityRole="button">
            <GlassCard borderRadius={24} padding={0}>
              <View style={styles.actionCard}>
                <View style={styles.actionCardLeft}>
                  <View style={styles.actionIcon}>
                    <MaterialCommunityIcons
                      name="login-variant"
                      size={28}
                      color={Colors.primary}
                    />
                  </View>
                  <View style={styles.actionTextContainer}>
                    <Text style={styles.actionTitle}>Join a Room</Text>
                    <Text style={styles.actionDesc}>
                      Got a 6-letter code? Enter it here
                    </Text>
                  </View>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={20}
                  color={Colors.textSubtle}
                />
              </View>
            </GlassCard>
          </Pressable>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(550).duration(600)}>
          <HomeStats />
        </Animated.View>
        </ScrollView>
    </View>
  );
}

// ─── Google sign-in pill ─────────────────────────────────────────────
function AuthPill({ compact = false }: { compact?: boolean }) {
  const session = useAuthStore((s) => s.session);
  const profile = useAuthStore((s) => s.profile);
  const loading = useAuthStore((s) => s.loading);
  const signOut = useAuthStore((s) => s.signOut);

  const handlePress = async () => {
    if (session) {
      const ok = await confirm({
        title: 'Log out of Interlude?',
        message: `Signed in as ${profile?.display_name ?? 'Interlude player'} with Google. You can sign back in anytime.`,
        confirmLabel: 'Log out',
        destructive: true,
        icon: 'log-out-outline',
      });
      if (!ok) return;
      await signOut();
      router.replace('/login');
      return;
    }
    router.replace('/login');
  };

  if (loading) return null;

  if (profile) {
    return (
      <Pressable onPress={handlePress} hitSlop={8} style={styles.authPill}>
        {profile.avatar_url ? (
          <Image source={{ uri: profile.avatar_url }} style={styles.authAvatar} />
        ) : (
          <View style={styles.authAvatar}>
            <Ionicons name="person" size={16} color={WARM_GOLD} />
          </View>
        )}
        {compact ? null : (
          <Text style={styles.authName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
          {profile.display_name?.trim().split(/\s+/)[0] || 'You'}
        </Text>
        )}
      </Pressable>
    );
  }

  return (
    <Pressable onPress={handlePress} hitSlop={8} style={styles.authPill}>
      <Ionicons name="logo-google" size={15} color={WARM_GOLD} />
      <Text style={styles.authName}>Sign in</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: Spacing.containerPadding,
    gap: Spacing.md,
  },
  header: {
    marginBottom: Spacing.sm,
    marginTop: Spacing.md,
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.xs,
    width: '100%',
  },
  authPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    maxWidth: 140,
    backgroundColor: 'rgba(24, 24, 24, 0.7)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    borderRadius: BorderRadius.full,
    paddingHorizontal: 10,
    marginLeft: 8,
  },
  authAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  authName: {
    fontFamily: 'Inter-Bold',
    fontSize: 13,
    lineHeight: 16,
    color: Colors.primary,
    flexShrink: 1,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  logoText: {
    fontFamily: 'Antonio',
    color: '#ffffff',
    letterSpacing: LOGO_SPACING,
    textTransform: 'uppercase',
    textShadowColor: 'rgba(0, 0, 0, 0.95)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
    flexShrink: 1,
  },
  subtitle: {
    fontFamily: 'Inter-Bold',
    fontSize: 15,
    color: '#ffffff',
    marginTop: 4,
    letterSpacing: 0.3,
    opacity: 0.95,
    textShadowColor: 'rgba(0, 0, 0, 0.95)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },

  // Action Cards
  actionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.lg,
  },
  actionCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
  },
  actionIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionIconMain: { backgroundColor: Colors.primary },
  actionTextContainer: {
    flex: 1,
  },
  actionTitle: {
    fontFamily: 'Inter-Bold',
    fontSize: 18,
    color: Colors.primary,
    marginBottom: 2,
  },
  actionDesc: {
    fontFamily: 'Inter',
    fontSize: 13,
    lineHeight: 18,
    color: Colors.textSubtle,
  },
});
