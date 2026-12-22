import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { goHome } from '../lib/nav';

/** Back button and title for a page opened on top of the tabs. */
export function PageHeader({ title }: { title: string }) {
  return (
    <View style={styles.row}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : goHome())}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <View style={styles.back}>
          <Ionicons name="chevron-back" size={22} color="#ffffff" />
        </View>
      </Pressable>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  back: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(24, 24, 24, 0.7)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  title: { flex: 1, fontFamily: 'Inter-Bold', fontSize: 22, lineHeight: 28, color: '#ffffff' },
});
