import React, { useEffect, useState } from 'react';
import { View, Image, StyleSheet } from 'react-native';
import type { ImageStyle } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { Artist } from '../services/catalog';
import { useArtistPhotos, WIKIMEDIA_HEADERS } from '../services/artistPhotos';
import { useArtistNamed } from '../services/artistsByName';
import { Colors } from '../constants/theme';

/**
 * Artist picture: their photo if there is a free one, else their album cover,
 * else a music note. Each layer stays underneath until the next has actually
 * loaded, so it never shows as an empty box and never flashes.
 */
export function ArtistAvatar({ artist, size, radius }: { artist: Artist; size: number; radius?: number }) {
  const photo = useArtistPhotos((s) => s.photos[artist.id]);
  return (
    <View style={[styles.frame, { width: size, height: size, borderRadius: radius ?? Math.round(size * 0.24) }]}>
      <MaterialCommunityIcons name="music-note" size={size * 0.42} color="#ffffff" />
      <Layer uri={artist.image} />
      <Layer
        uri={photo?.url}
        headers={WIKIMEDIA_HEADERS}
        // Portraits are cut from the top, where the face is, not the middle.
        style={photo && photo.ratio < 1 ? { bottom: undefined, height: size / photo.ratio } : undefined}
      />
    </View>
  );
}

/**
 * The same picture for an artist known only by name. The screen looks its
 * artists up with useArtistsByName; `cover` shows meanwhile, if there is one.
 */
export function NamedArtistAvatar({
  name,
  cover,
  size,
  radius,
}: {
  name: string;
  cover?: string | null;
  size: number;
  /** Corner size; follows the picture's size unless given. */
  radius?: number;
}) {
  const found = useArtistNamed(name);
  return (
    <ArtistAvatar
      artist={{ id: found?.id ?? '', name, image: cover || found?.image || '' }}
      size={size}
      radius={radius}
    />
  );
}

function Layer({ uri, headers, style }: { uri?: string; headers?: Record<string, string>; style?: ImageStyle }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [uri]);

  if (!uri || failed) return null;
  return (
    <Image
      source={{ uri, headers }}
      // Decode at the shown size on Android instead of full resolution.
      resizeMethod="resize"
      style={[StyleSheet.absoluteFill, style, { opacity: loaded ? 1 : 0 }]}
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
    />
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surfaceContainer,
  },
});
