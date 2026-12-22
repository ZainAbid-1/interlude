/// <reference path="../nativewind-env.d.ts" />
import '../global.css';
import React, { useEffect } from 'react';
import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, Text, Pressable } from 'react-native';
import type { ErrorBoundaryProps } from 'expo-router';
import {
  useFonts,
  Inter_400Regular,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { PlayfairDisplay_700Bold } from '@expo-google-fonts/playfair-display';
import { BebasNeue_400Regular } from '@expo-google-fonts/bebas-neue';
import { Antonio_700Bold } from '@expo-google-fonts/antonio';
import { LeagueGothic_400Regular } from '@expo-google-fonts/league-gothic';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Colors } from '../constants/theme';
import { useAuthStore } from '../store/authStore';
import { useInviteStore } from '../store/inviteStore';
import { useGameStore } from '../store/gameStore';
import { useRoomStore } from '../store/roomStore';
import { goHome } from '../lib/nav';
import { GameInviteBanner } from '../components/GameInviteBanner';
import { NoticeToast } from '../components/NoticeToast';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { HowToPlaySheet } from '../components/HowToPlaySheet';
import { usePushNotifications } from '../hooks/usePushNotifications';

// Keep splash visible until fonts load
SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * Any screen that fails shows this instead of closing the whole app (a
 * crash in a release build used to force-close Interlude). A match in
 * progress is left properly, so the opponent isn't kept waiting.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    console.error('[app] screen failed', error);
  }, [error]);
  const recover = () => {
    try {
      const g = useGameStore.getState();
      if (g.roomId && !g.gameOver) g.leaveMatch();
      useRoomStore.getState().resetRoom();
    } catch {}
    void retry().finally(() => {
      try {
        goHome();
      } catch {}
    });
  };
  return (
    <View style={{ flex: 1, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 }}>
      <Text style={{ color: '#ffffff', fontSize: 20, fontWeight: '700', textAlign: 'center' }}>Something went wrong</Text>
      <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 15, textAlign: 'center', lineHeight: 21 }}>
        Interlude hit a problem on this screen. Your account and results are safe.
      </Text>
      <Pressable onPress={recover} accessibilityRole="button" style={{ marginTop: 12 }}>
        <View style={{ height: 52, paddingHorizontal: 28, borderRadius: 26, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#000000', fontSize: 16, fontWeight: '700' }}>Back to Home</Text>
        </View>
      </Pressable>
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Inter: Inter_400Regular,
    'Inter-Bold': Inter_700Bold,
    PlayfairDisplay: PlayfairDisplay_700Bold,
    BebasNeue: BebasNeue_400Regular,
    Antonio: Antonio_700Bold,
    LeagueGothic: LeagueGothic_400Regular,
  });

  // Restore Supabase auth session + subscribe to changes
  const hydrate = useAuthStore((s) => s.hydrate);
  useEffect(() => {
    const unsubscribe = hydrate();
    return unsubscribe;
  }, [hydrate]);

  // Listen for friend challenges while signed in, on any screen.
  const userId = useAuthStore((s) => s.session?.user?.id);
  useEffect(() => {
    if (!userId) return;
    useInviteStore.getState().start(userId);
    return () => {
      useInviteStore.getState().stop();
      // Logged out (or another account): nothing of theirs may carry over.
      const g = useGameStore.getState();
      if (g.roomId && !g.gameOver) g.leaveMatch();
      else g.resetGame();
      useRoomStore.getState().resetRoom();
    };
  }, [userId]);

  // Phone notifications: taps are acted on once signed in and past the
  // start screen (which redirects while the app opens).
  const pathname = usePathname();
  usePushNotifications(userId, fontsLoaded && !!userId && pathname !== '/');

  useEffect(() => {
    if (fontsLoaded) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded]);

  if (!fontsLoaded) {
    return <View style={{ flex: 1, backgroundColor: Colors.background }} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: Colors.background },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="login" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="username" options={{ gestureEnabled: false }} />
        <Stack.Screen name="friend/[id]" />
        <Stack.Screen name="create" />
        <Stack.Screen name="join" />
        <Stack.Screen
          name="game"
          options={{
            animation: 'slide_from_bottom',
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="results"
          options={{
            animation: 'slide_from_bottom',
            gestureEnabled: false,
          }}
        />
      </Stack>
      <GameInviteBanner />
      <NoticeToast />
      <ConfirmSheet />
      <HowToPlaySheet />
    </GestureHandlerRootView>
  );
}
