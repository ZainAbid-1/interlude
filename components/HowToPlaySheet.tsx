import React from 'react';
import { View, Text, Pressable, StyleSheet, Modal } from 'react-native';
import Animated, { FadeIn, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { Colors, Spacing, BorderRadius } from '../constants/theme';

const SEEN_KEY = 'interlude.howToPlaySeen.v1';

type HowToPlayState = {
  visible: boolean;
  onClosed: (() => void) | null;
  open: (onClosed?: () => void) => void;
  close: () => void;
};

const useHowToPlay = create<HowToPlayState>((set, get) => ({
  visible: false,
  onClosed: null,
  open: (onClosed) => set({ visible: true, onClosed: onClosed ?? null }),
  close: () => {
    const done = get().onClosed;
    set({ visible: false, onClosed: null });
    done?.();
  },
}));

/** Open the "How to play" card (e.g. from a "?" button). */
export function openHowToPlay() {
  useHowToPlay.getState().open();
}

/**
 * Show the card the first time the app is used on this phone. Resolves once
 * it is closed (or straight away if it was seen before), so other prompts can
 * wait their turn instead of stacking on top of it.
 */
export async function showHowToPlayOnce(): Promise<void> {
  try {
    if (await AsyncStorage.getItem(SEEN_KEY)) return;
    await AsyncStorage.setItem(SEEN_KEY, '1');
  } catch {
    return;
  }
  await new Promise<void>((resolve) => useHowToPlay.getState().open(resolve));
}

const STEPS: { icon: keyof typeof Ionicons.glyphMap; title: string; text: string }[] = [
  {
    icon: 'people-outline',
    title: 'Pick an artist, invite a friend',
    text: 'Create a room for any artist, then challenge a friend or share the 6-letter code.',
  },
  {
    icon: 'musical-notes-outline',
    title: 'Listen to a 3-second clip',
    text: 'Each match has 10 rounds. You both hear the same short clip at the same time.',
  },
  {
    icon: 'flash-outline',
    title: 'Tap the right song, fast',
    text: 'Pick from 4 options. Right answers score 100 points plus up to 100 for speed.',
  },
];

/** Bottom card explaining the game in three steps. Mounted once at the root. */
export function HowToPlaySheet() {
  const visible = useHowToPlay((s) => s.visible);
  const close = useHowToPlay((s) => s.close);
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
    >
      {visible ? (
        <View style={styles.root}>
          <Animated.View entering={FadeIn.duration(160)} style={StyleSheet.absoluteFill}>
            <Pressable
              style={styles.backdrop}
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="Close how to play"
            />
          </Animated.View>

          <Animated.View
            entering={SlideInDown.duration(260)}
            style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.md }]}
            accessibilityViewIsModal
          >
            <BlurView intensity={60} tint="dark" style={StyleSheet.absoluteFill} />
            <View style={styles.sheetTint} />
            <View style={styles.handle} />

            <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.4}>
              How to play
            </Text>

            <View style={styles.steps}>
              {STEPS.map((s, i) => (
                <View
                  key={s.title}
                  style={styles.step}
                  accessible
                  accessibilityLabel={`Step ${i + 1}: ${s.title}. ${s.text}`}
                >
                  <View style={styles.stepIcon}>
                    <Ionicons name={s.icon} size={22} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.stepTitle} maxFontSizeMultiplier={1.4}>
                      {i + 1}. {s.title}
                    </Text>
                    <Text style={styles.stepText} maxFontSizeMultiplier={1.4}>
                      {s.text}
                    </Text>
                  </View>
                </View>
              ))}
            </View>

            <Pressable onPress={close} accessibilityRole="button" style={styles.buttonWrap}>
              <View style={styles.button}>
                <Text style={styles.buttonText} maxFontSizeMultiplier={1.3}>
                  Got it
                </Text>
              </View>
            </Pressable>
          </Animated.View>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  sheet: {
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    overflow: 'hidden',
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: Spacing.lg,
    paddingTop: 10,
  },
  sheetTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 15, 15, 0.92)',
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    marginBottom: Spacing.lg,
  },
  title: {
    fontFamily: 'Inter-Bold',
    fontSize: 22,
    lineHeight: 28,
    color: '#ffffff',
    textAlign: 'center',
  },
  steps: {
    gap: 14,
    marginTop: Spacing.lg,
  },
  step: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'flex-start',
  },
  stepIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTitle: {
    fontFamily: 'Inter-Bold',
    fontSize: 16,
    lineHeight: 22,
    color: '#ffffff',
  },
  stepText: {
    fontFamily: 'Inter',
    fontSize: 14,
    lineHeight: 20,
    color: Colors.textSubtle,
    marginTop: 2,
  },
  buttonWrap: {
    marginTop: Spacing.lg,
  },
  button: {
    height: 52,
    borderRadius: 26,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontFamily: 'Inter-Bold',
    fontSize: 16,
    color: '#000000',
  },
});
