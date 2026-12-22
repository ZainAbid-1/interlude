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
 * Android and web: the same dark glass, but solid enough that the album covers
 * behind never show through the text.
 */
function androidTint(intensity: number) {
  const alpha = 0.8 + 0.12 * Math.min(1, Math.max(0, intensity / 100));
  return `rgba(26, 26, 26, ${alpha.toFixed(3)})`;
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
  },
  // Dark tint and hairline border in one view (see GlassCard).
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
