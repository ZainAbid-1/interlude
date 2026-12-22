import React, { useState } from 'react';
import { View, TextInput, StyleSheet, Text } from 'react-native';
import { Colors, BorderRadius, Spacing } from '../constants/theme';

interface RoomCodeInputProps {
  value: string;
  onChange: (code: string) => void;
  maxLength?: number;
  autoFocus?: boolean;
  onFocus?: () => void;
  /** Called when the person typed a letter no code ever contains. */
  onRejected?: () => void;
}

/** Room codes never use 0, O, 1 or I, so they can't be confused. */
export const ROOM_CODE_CHARS = /[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/;

/** Pulls a 6-character room code out of pasted text, e.g. a WhatsApp invite. */
export function extractRoomCode(text: string): string | null {
  const match = text.toUpperCase().match(/\b[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}\b/);
  return match ? match[0] : null;
}

/**
 * Stylized 6-character room code input.
 * Each character gets its own box for a premium feel.
 */
export function RoomCodeInput({
  value,
  onChange,
  maxLength = 6,
  autoFocus,
  onFocus,
  onRejected,
}: RoomCodeInputProps) {
  const [isFocused, setIsFocused] = useState(false);

  const handleChange = (text: string) => {
    const upper = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const cleaned = upper.split('').filter((c) => ROOM_CODE_CHARS.test(c)).join('');
    if (cleaned.length < upper.length) onRejected?.();
    onChange(cleaned.slice(0, maxLength));
  };

  const chars = value.split('');

  return (
    <View style={styles.container}>
      <View style={styles.boxes}>
        {Array.from({ length: maxLength }).map((_, i) => (
          <View
            key={i}
            style={[
              styles.box,
              isFocused && i === chars.length && styles.boxActive,
              chars[i] && styles.boxFilled,
            ]}
          >
            <Text style={styles.char}>{chars[i] || ''}</Text>
          </View>
        ))}
      </View>
      <TextInput
        style={styles.hiddenInput}
        value={value}
        onChangeText={handleChange}
        onFocus={() => {
          setIsFocused(true);
          onFocus?.();
        }}
        autoFocus={autoFocus}
        accessibilityLabel={`Room code, ${value.length} of ${maxLength} characters entered`}
        onBlur={() => setIsFocused(false)}
        maxLength={maxLength}
        autoCapitalize="characters"
        autoCorrect={false}
        keyboardType="default"
        caretHidden
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    width: '100%',
  },
  boxes: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  box: {
    // 44 wide, or less when six don't fit (narrow phones).
    flex: 1,
    maxWidth: 44,
    height: 56,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.outlineVariant,
    backgroundColor: Colors.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxActive: {
    borderColor: Colors.primary,
    borderWidth: 2,
  },
  boxFilled: {
    borderColor: Colors.textSubtle,
    backgroundColor: Colors.surfaceContainer,
  },
  char: {
    fontFamily: 'Inter',
    fontSize: 20,
    fontWeight: '700',
    color: Colors.primary,
    letterSpacing: 2,
  },
  hiddenInput: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0,
    fontSize: 20,
  },
});
