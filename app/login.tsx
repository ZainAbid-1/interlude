import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { WORDMARK_TEXT, wordmarkFontSize } from '../constants/wordmark';
import { useRouter } from 'expo-router';
import Animated, {
  Easing,
  FadeInDown,
  FadeInUp,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { AlbumCollageBackground } from '../components/AlbumCollageBackground';
import { useAuthStore } from '../store/authStore';
import { notify } from '../store/noticeStore';
import { Colors, Spacing } from '../constants/theme';

// The wordmark is sized from the live window width so "INTERLUDE." always
// fits on one line, whatever the phone or its font-size setting.
function titleLayout(windowWidth: number) {
  const letterSpacing = Math.min(6, windowWidth * 0.012);
  const size = wordmarkFontSize(windowWidth - Spacing.gutter * 2 - 8, letterSpacing, 58);
  return { size, letterSpacing };
}

export default function LoginScreen() {
  const router = useRouter();
  const signInWithGoogle = useAuthStore((s) => s.signInWithGoogle);
  const [signingIn, setSigningIn] = useState(false);
  const [pressed, setPressed] = useState(false);
  const { width: windowWidth } = useWindowDimensions();
  const title = titleLayout(windowWidth);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    try {
      const { error, leaving } = await signInWithGoogle();
      if (leaving) {
        // Web: stay here until the sign-in page opens. The button comes back
        // after a while in case it never does (or the player returns).
        setTimeout(() => setSigningIn(false), 8000);
        return;
      }
      setSigningIn(false);
      if (error) {
        notify.error("Couldn't sign in with Google", error, {
          action: { label: 'Try again', onPress: () => handleGoogleSignIn() },
        });
      } else {
        router.replace('/(tabs)');
      }
    } catch (e) {
      setSigningIn(false);
      notify.error("Couldn't sign in", (e as Error)?.message ?? 'Something went wrong. Try again.', {
        action: { label: 'Try again', onPress: () => handleGoogleSignIn() },
      });
    }
  };

  return (
    <View style={styles.container}>
      <AlbumCollageBackground />

      <View style={styles.content}>
        {/* Title in exact Antonio font in the middle of the screen */}
        <Animated.View entering={FadeInDown.delay(100).duration(800)} style={styles.titleContainer}>
          <Text
            style={[
              styles.title,
              { fontSize: title.size, letterSpacing: title.letterSpacing, lineHeight: Math.round(title.size * 1.12) },
            ]}
            numberOfLines={1}
            allowFontScaling={false}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
          >
            {WORDMARK_TEXT}
          </Text>
        </Animated.View>

        {/* Google sign-in link / button */}
        <Animated.View entering={FadeInUp.delay(300).duration(800)} style={styles.actionContainer}>
          <View style={styles.buttonWrap}>
            {signingIn ? null : <Glow />}
            <Pressable
              onPress={handleGoogleSignIn}
              onPressIn={() => setPressed(true)}
              onPressOut={() => setPressed(false)}
              disabled={signingIn}
              accessibilityRole="button"
              accessibilityLabel="Continue with Google. Sign in or create an account."
              accessibilityState={{ disabled: signingIn, busy: signingIn }}
            >
              <View style={[styles.googleButton, pressed && styles.buttonPressed, signingIn && styles.buttonDisabled]}>
                {signingIn ? (
                  <ActivityIndicator color="#0a0a0a" size="small" />
                ) : (
                  <Ionicons name="logo-google" size={20} color="#0a0a0a" />
                )}
                <Text style={styles.googleButtonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {signingIn ? 'Signing in...' : 'Continue with Google'}
                </Text>
              </View>
            </Pressable>
          </View>
          <Text style={styles.hint}>New here? This creates your account too.</Text>
        </Animated.View>
      </View>
    </View>
  );
}

/** A soft light behind the button and a ring that spreads from it: "tap here". */
function Glow() {
  const still = useReducedMotion();
  const wave = useSharedValue(0);

  useEffect(() => {
    if (still) return;
    wave.value = withRepeat(withTiming(1, { duration: 2000, easing: Easing.out(Easing.quad) }), -1);
  }, [still, wave]);

  const glow = useAnimatedStyle(() => ({ opacity: still ? 0.8 : interpolate(wave.value, [0, 0.4, 1], [0.45, 1, 0.45]) }));
  const ring = useAnimatedStyle(() => ({
    opacity: still ? 0 : interpolate(wave.value, [0, 0.15, 1], [0, 0.7, 0]),
    transform: [{ scaleX: 1 + wave.value * 0.12 }, { scaleY: 1 + wave.value * 0.6 }],
  }));

  return (
    <>
      <Animated.View pointerEvents="none" style={[styles.glow, glow]} />
      <Animated.View pointerEvents="none" style={[styles.ring, ring]} />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.gutter,
    zIndex: 10,
  },
  titleContainer: {
    alignItems: 'center',
    marginBottom: 44,
  },
  title: {
    fontFamily: 'Antonio',
    color: '#ffffff',
    textTransform: 'uppercase',
    textAlign: 'center',
    textShadowColor: 'rgba(255, 255, 255, 0.35)',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 16,
  },
  actionContainer: {
    width: '100%',
    maxWidth: 320,
    alignItems: 'center',
    gap: 20,
  },
  buttonWrap: { width: '100%' },
  // Both sit exactly behind the button and only show around its edges.
  glow: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 28,
    backgroundColor: '#ffffff',
    boxShadow: '0px 0px 32px 8px rgba(255, 255, 255, 0.6)',
  },
  ring: { ...StyleSheet.absoluteFillObject, borderRadius: 28, borderWidth: 2, borderColor: '#ffffff' },
  googleButton: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 24,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: '#ffffff',
  },
  buttonPressed: { backgroundColor: '#d9d9d9' },
  buttonDisabled: { opacity: 0.7 },
  googleButtonText: { fontFamily: 'Inter-Bold', fontSize: 16, color: '#0a0a0a', flexShrink: 1 },
  hint: { fontFamily: 'Inter', fontSize: 13, lineHeight: 18, color: Colors.textSubtle, textAlign: 'center' },
});
