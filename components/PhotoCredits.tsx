import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, Linking } from 'react-native';
import type { Artist } from '../services/catalog';
import { useArtistPhotos } from '../services/artistPhotos';
import { Colors } from '../constants/theme';

/** Photographer and licence of each photo on screen, as the licences ask. */
export function PhotoCredits({ artists, inCard }: { artists: Artist[]; inCard?: boolean }) {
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
  credits: { padding: 8, gap: 6 },
  creditsInCard: { paddingHorizontal: 14, paddingBottom: 12 },
  creditText: { fontFamily: 'Inter', fontSize: 11, lineHeight: 16, color: Colors.textSubtle },
});
