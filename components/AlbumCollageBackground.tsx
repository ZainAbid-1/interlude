import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  View,
  Image,
  StyleSheet,
  AccessibilityInfo,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  withDelay,
  cancelAnimation,
  Easing,
  interpolate,
} from 'react-native-reanimated';
import { useIsFocused } from '@react-navigation/native';

// Official album artwork from Apple, each from the artist's own verified
// profile, 300px: the cards are 120px.
const ALBUM_COVERS = [
  'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/30/66/90/306690d4-2a29-402e-e406-6b319ce7731a/886447227169.jpg/300x300bb.jpg', // ASTROWORLD - Travis Scott
  'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/11/36/38/1136384a-eebc-697a-c005-d890e41c0854/21UM1IM07518.rgb.jpg/300x300bb.jpg', // Certified Lover Boy - Drake
  'https://is1-ssl.mzstatic.com/image/thumb/Music112/v4/86/c9/bb/86c9bb30-fe3d-442e-33c1-c106c4d23705/17UMGIM88776.rgb.jpg/300x300bb.jpg', // DAMN. - Kendrick Lamar
  'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/6f/bc/e6/6fbce6c4-c38c-72d8-4fd0-66cfff32f679/20UMGIM12176.rgb.jpg/300x300bb.jpg', // After Hours - The Weeknd
  'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/e6/65/4c/e6654cb0-682e-caeb-bd48-10c030f1325e/198846672137.jpg/300x300bb.jpg', // Open Letter - Talha Anjum
  'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/06/bd/e1/06bde161-335b-87fa-650a-f0d04bd9f55d/5021732889621.jpg/300x300bb.jpg', // P-POP CULTURE - Karan Aujla
  'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/08/d9/3e/08d93e16-fe19-db92-b432-5d9824399bc9/196872019032.jpg/300x300bb.jpg', // ROCKSTAR WITHOUT A GUITAR - Umair
];

// Warm the image cache once at module load so the covers are decoded on a
// background thread before any screen mounts. Rendering then hits the cache and
// never pops in — the #1 source of background jank was remote decode stutter.
for (const url of ALBUM_COVERS) {
  Image.prefetch(url).catch(() => {});
}

// Card configuration for a scattered collage look.
interface CardConfig {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  albumIndex: number;
}

const CARD_SIZE = 120;

function generateCards(): CardConfig[] {
  return [
    // Row 1 - top area
    { x: -25, y: -40, rotation: -12, scale: 0.85, albumIndex: 0 },
    { x: 200, y: -50, rotation: -5, scale: 0.9, albumIndex: 1 },
    { x: 340, y: -30, rotation: 15, scale: 0.72, albumIndex: 2 },

    // Row 2
    { x: -20, y: 120, rotation: 6, scale: 0.78, albumIndex: 3 },
    { x: 150, y: 130, rotation: -9, scale: 0.88, albumIndex: 4 },
    { x: 285, y: 90, rotation: 11, scale: 0.8, albumIndex: 5 },

    // Row 3
    { x: -30, y: 290, rotation: -14, scale: 0.9, albumIndex: 6 },
    { x: 120, y: 300, rotation: 4, scale: 0.74, albumIndex: 2 },
    { x: 275, y: 270, rotation: -7, scale: 0.84, albumIndex: 0 },

    // Row 4
    { x: 40, y: 470, rotation: 8, scale: 0.8, albumIndex: 5 },
    { x: 230, y: 455, rotation: -11, scale: 0.88, albumIndex: 1 },
    { x: 330, y: 520, rotation: 12, scale: 0.7, albumIndex: 3 },
  ];
}

/**
 * A static album tile. Every per-card property (rotation/scale/position) is set
 * once and never animated, so a card costs nothing per frame. The whole collage
 * moves as a single layer instead (see AlbumCollageBackground), which is what
 * keeps 12 covers on screen without burning the UI thread.
 */
const FloatingCard = memo(function FloatingCard({
  config,
}: {
  config: CardConfig;
}) {
  return (
    <View
      style={[
        styles.card,
        {
          left: config.x,
          top: config.y,
          width: CARD_SIZE,
          height: CARD_SIZE,
          transform: [
            { rotate: `${config.rotation}deg` },
            { scale: config.scale },
          ],
        },
      ]}
    >
      <Image
        source={{ uri: ALBUM_COVERS[config.albumIndex] }}
        style={styles.albumImage}
        // Downscale at decode time on Android (iOS ignores this prop) so we
        // don't hold 12 full-res 640x640 bitmaps in memory.
        resizeMethod="resize"
        fadeDuration={0}
      />
      {/* Mini player UI overlay */}
      <View style={styles.playerOverlay}>
        <View style={styles.playerDot} />
        <View style={styles.playerProgress}>
          <View style={styles.playerProgressFill} />
        </View>
      </View>
    </View>
  );
});

export function AlbumCollageBackground() {
  const cards = useMemo(() => generateCards(), []);
  const isFocused = useIsFocused();
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReducedMotion(value);
    });
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReducedMotion
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  // A single gentle drift applied to the ONE layer that holds every cover.
  // One animation instead of N per-card animations = near-zero UI cost.
  const drift = useSharedValue(0);

  useEffect(() => {
    if (!isFocused || reducedMotion) {
      drift.value = 0;
      cancelAnimation(drift);
      return;
    }
    drift.value = withDelay(
      300,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 9000, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 9000, easing: Easing.inOut(Easing.sin) })
        ),
        -1,
        true
      )
    );
  }, [isFocused, reducedMotion, drift]);

  const collageStyle = useAnimatedStyle(() => {
    const translateX = interpolate(drift.value, [0, 1], [0, 10]);
    const translateY = interpolate(drift.value, [0, 1], [0, 8]);
    return { transform: [{ translateX }, { translateY }] };
  });

  return (
    <View style={styles.container} pointerEvents="none">
      {/* Base dark gradient */}
      <LinearGradient
        colors={['#0e0e0e', '#0a0a0a', '#131313', '#050505']}
        locations={[0, 0.3, 0.6, 1]}
        style={StyleSheet.absoluteFill}
      />

      {/* Album cards — one animated layer for the whole collage */}
      <Animated.View
        style={[styles.cardsContainer, collageStyle]}
        // Composited once into a single hardware texture so moving it never
        // re-rasterizes the 12 images underneath. Android only.
        renderToHardwareTextureAndroid={Platform.OS === 'android'}
      >
        {cards.map((config, index) => (
          <FloatingCard key={index} config={config} />
        ))}
      </Animated.View>

      {/* Neutral light overlays */}
      <View style={styles.goldGlow1} />
      <View style={styles.amberGlow} />
      <View style={styles.emberGlow} />
      <View style={styles.bronzeGlow} />

      {/* Dark vignette overlays for readability */}
      <LinearGradient
        colors={[
          'rgba(0, 0, 0, 0.35)',
          'rgba(0, 0, 0, 0.6)',
          'rgba(0, 0, 0, 0.85)',
          'rgba(0, 0, 0, 0.97)',
        ]}
        locations={[0, 0.25, 0.6, 1]}
        style={StyleSheet.absoluteFill}
      />

      {/* Top fade for status bar */}
      <LinearGradient
        colors={['rgba(0, 0, 0, 0.96)', 'rgba(0, 0, 0, 0.4)', 'transparent']}
        locations={[0, 0.4, 1]}
        style={styles.topFade}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  cardsContainer: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    position: 'absolute',
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(20, 20, 20, 0.5)',
    // Border instead of elevation/shadow: shadows on animated views force
    // Android to re-rasterize a hardware layer every frame (a major jank
    // source), and on iOS they are clipped by `overflow: hidden` anyway.
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  albumImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  playerOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 8,
    paddingBottom: 6,
    paddingTop: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  playerDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.7)',
  },
  playerProgress: {
    flex: 1,
    height: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 1,
  },
  playerProgressFill: {
    width: '60%',
    height: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.6)',
    borderRadius: 1,
  },
  goldGlow1: {
    position: 'absolute',
    top: '15%',
    left: '-10%',
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  amberGlow: {
    position: 'absolute',
    bottom: '25%',
    right: '-15%',
    width: 350,
    height: 350,
    borderRadius: 175,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  emberGlow: {
    position: 'absolute',
    top: '40%',
    right: '10%',
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
  bronzeGlow: {
    position: 'absolute',
    bottom: '10%',
    left: '20%',
    width: 250,
    height: 250,
    borderRadius: 125,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
  topFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 120,
  },
});