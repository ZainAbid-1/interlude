import React from 'react';
import { View, StyleSheet, ViewProps, Platform } from 'react-native';
import { BlurView } from 'expo-blur';
import { Colors, BorderRadius } from '../constants/theme';

interface GlassCardProps extends ViewProps {
  children: React.ReactNode;
  borderRadius?: number;
  intensity?: number;
  padding?: number;
}

/**
 * Frosted-glass card.
 *
 * iOS draws a real blur behind it. Android's BlurView without an experimental
 * blur method only paints a tint, so there the card is a single view with the
 * tint and border on itself: one layer instead of four, which matters with a
 * dozen cards scrolling over the album background.
 */
export function GlassCard({
  children,
  borderRadius = BorderRadius.xl,
  intensity = 40,
  padding = 24,
  style,
  ...props
}: GlassCardProps) {
  const flex = style && !Array.isArray(style) && typeof style === 'object' && 'flex' in style
    ? { flex: (style as { flex?: number }).flex }
    : undefined;

  if (Platform.OS !== 'ios') {
    return (
      <View style={[styles.flat, { borderRadius, backgroundColor: androidTint(intensity) }, style]} {...props}>
        <View style={[{ padding }, flex]}>{children}</View>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        {
          borderRadius,
          overflow: 'hidden',
        },
        style,
      ]}
      {...props}
    >
      <BlurView
        intensity={intensity}
        tint="dark"
        style={[StyleSheet.absoluteFill]}
      />
      <View style={[styles.overlay, { borderRadius }]} />
      <View style={[styles.border, { borderRadius }]} />
      <View style={[{ padding }, flex]}>{children}</View>
    </View>
  );
}

/**
 * The exact colour Android showed before: expo-blur's dark tint
 * (rgb 25, alpha intensity x 0.69) under the card's rgba(30,30,30,0.4) overlay.
 */
function androidTint(intensity: number) {
  const blur = Math.min(1, Math.max(0, intensity / 100)) * 0.69;
  const alpha = 1 - (1 - blur) * (1 - 0.4);
  const rgb = Math.round((25 * blur * (1 - 0.4) + 30 * 0.4) / alpha);
  return `rgba(${rgb}, ${rgb}, ${rgb}, ${alpha.toFixed(3)})`;
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
  },
  // Android: the BlurView there was only ever a tint; this is the same look
  // (dark tint over the background, hairline border) in one view.
  flat: {
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    overflow: 'hidden',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: Colors.glassBg,
  },
  border: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
});
