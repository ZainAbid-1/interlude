import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator, Keyboard } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { AlbumCollageBackground } from '../components/AlbumCollageBackground';
import { GlassCard } from '../components/GlassCard';
import { PageHeader } from '../components/PageHeader';
import { RoomCodeInput, extractRoomCode } from '../components/RoomCodeInput';
import { useRoomStore } from '../store/roomStore';
import { notify } from '../store/noticeStore';
import { Colors, Spacing, BorderRadius } from '../constants/theme';

/** Opening the keyboard while the page still slides in can leave it closed. */
const FOCUS_DELAY_MS = 400;

/** Join a Room: type or paste the 6-letter code. Everything sits above the keyboard. */
export default function JoinRoomScreen() {
  const insets = useSafeAreaInsets();
  const [joinCode, setJoinCode] = useState('');
  const [codeHint, setCodeHint] = useState<string | null>(null);
  const joiningRoom = useRoomStore((s) => s.joiningRoom);
  const joinRoom = useRoomStore((s) => s.joinRoom);

  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), FOCUS_DELAY_MS);
    return () => clearTimeout(t);
  }, []);

  const pasteCode = async () => {
    const text = await Clipboard.getStringAsync().catch(() => '');
    const code = extractRoomCode(text ?? '');
    if (code) {
      setJoinCode(code);
      setCodeHint(null);
      Keyboard.dismiss();
    } else {
      setCodeHint('No room code found in what you copied.');
    }
  };

  const handleJoinRoom = async () => {
    if (joinCode.length === 6) {
      const res = await joinRoom(joinCode);
      if (!res.ok) {
        notify.error("Couldn't join that room", res.error ?? 'Check the code and try again.');
        return;
      }
      router.push('/game');
    }
  };

  const ready = joinCode.length === 6 && !joiningRoom;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <AlbumCollageBackground />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + Spacing.lg }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <PageHeader title="Join a Room" />
        <Text style={styles.intro}>Enter the 6-letter code your friend shared with you.</Text>

        <GlassCard borderRadius={20} padding={16}>
          <View style={styles.joinLabelRow}>
            <Text style={styles.joinLabel}>Room Code</Text>
            <Pressable onPress={pasteCode} hitSlop={8} accessibilityRole="button" accessibilityLabel="Paste room code">
              <View style={styles.pasteButton}>
                <Ionicons name="clipboard-outline" size={14} color="#ffffff" />
                <Text style={styles.pasteButtonText}>Paste</Text>
              </View>
            </Pressable>
          </View>
          <View style={styles.joinInputContainer}>
            <RoomCodeInput
              key={settled ? 'settled' : 'opening'}
              value={joinCode}
              onChange={(c) => {
                setJoinCode(c);
                if (c.length === 0) setCodeHint(null);
              }}
              autoFocus={settled && joinCode.length === 0}
              onRejected={() => setCodeHint('Codes never use 0, O, 1 or I.')}
            />
          </View>
          {codeHint ? (
            <Text style={styles.codeHint} accessibilityLiveRegion="polite">
              {codeHint}
            </Text>
          ) : null}
          <Pressable
            onPress={handleJoinRoom}
            disabled={!ready}
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready }}
          >
            <View style={[styles.joinButton, !ready && styles.joinButtonDisabled]}>
              {joiningRoom ? (
                <ActivityIndicator size="small" color={Colors.background} />
              ) : (
                <Text style={styles.joinButtonText}>
                  {joinCode.length === 0
                    ? 'Enter the 6-letter code'
                    : joinCode.length < 6
                      ? `${6 - joinCode.length} more to go`
                      : 'Join Room'}
                </Text>
              )}
            </View>
          </Pressable>
        </GlassCard>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0a0a0a' },
  content: { paddingHorizontal: Spacing.containerPadding, paddingTop: Spacing.md, gap: Spacing.md },
  intro: { fontFamily: 'Inter', fontSize: 14, lineHeight: 20, color: Colors.onSurfaceVariant },

  joinLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  joinLabel: {
    fontFamily: 'Inter',
    fontSize: 13,
    color: Colors.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 2,
  },
  pasteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  pasteButtonText: {
    fontFamily: 'Inter-Bold',
    fontSize: 13,
    color: '#ffffff',
  },
  joinInputContainer: {
    marginBottom: Spacing.sm,
  },
  codeHint: {
    fontFamily: 'Inter',
    fontSize: 13,
    color: Colors.textSubtle,
    textAlign: 'center',
    marginBottom: Spacing.sm,
  },
  joinButton: {
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.lg,
    minHeight: 54,
    justifyContent: 'center',
    alignItems: 'center',
  },
  joinButtonDisabled: {
    opacity: 0.3,
  },
  joinButtonText: {
    fontFamily: 'Inter-Bold',
    fontSize: 15,
    color: Colors.background,
  },
});