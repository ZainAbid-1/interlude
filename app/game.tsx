import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  Dimensions,
  Pressable,
  ActivityIndicator,
  ScrollView,
  BackHandler,
  AccessibilityInfo,
} from 'react-native';
import { router } from 'expo-router';
import { haptic } from '../lib/haptics';
import { openHowToPlay } from '../components/HowToPlaySheet';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withSequence,
  FadeIn,
  FadeInDown,
  FadeOut,
  ZoomIn,
} from 'react-native-reanimated';
import { MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassCard } from '../components/GlassCard';
import { AnswerButton } from '../components/AnswerButton';
import { ProgressBar } from '../components/ProgressBar';
import { useGameStore, ROUND_DURATION_MS, getRoundStartAt, forfeitMatch } from '../store/gameStore';
import { confirm } from '../store/noticeStore';
import { previewCredit } from '../services/musicLinks';
import { useRoomStore } from '../store/roomStore';
import { useInviteStore } from '../store/inviteStore';
import { useClipPlayback, CLIP_DURATION_MS } from '../hooks/useClipPlayback';
import { Colors, Spacing, BorderRadius } from '../constants/theme';
import { goHome } from '../lib/nav';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

/** The Interlude mark (cream note on transparent), shown until the cover is revealed. */
const INTERLUDE_MARK = require('../assets/android-icon-foreground.png');

type AnswerState = 'default' | 'selected' | 'correct' | 'incorrect' | 'dimmed';

export default function GameScreen() {
  const insets = useSafeAreaInsets();

  const roomId = useRoomStore((s) => s.roomId);
  const isHost = useRoomStore((s) => s.isHost);

  const {
    currentRoundIndex,
    totalRounds,
    currentRound,
    roundState,
    countdownValue,
    selectedAnswer,
    isCorrect,
    pointsAwarded,
    playerScore,
    opponentScore,
    rounds,
    loading,
    error,
    gameOver,
    initGame,
    submitAnswer,
  } = useGameStore();

  // Track name + album art are spoilers: reveal only after the player has
  // committed an answer (or the round resolves on timeout).
  const revealTrack =
    roundState === 'answered' || roundState === 'result';

  const previewUrl = currentRound?.track?.preview_url ?? null;
  const coverUrl = currentRound?.track?.album_art_url ?? null;
  // The cover fades in only once it has actually loaded; reset per round.
  const [coverLoaded, setCoverLoaded] = useState(false);
  useEffect(() => {
    setCoverLoaded(false);
  }, [coverUrl]);
  const clipStartMs = currentRound?.track?.clip_start_ms ?? 0;
  const { playClip, stopClip, clipStarted, getClipSkipMs } = useClipPlayback(
    previewUrl,
    clipStartMs
  );

  // `clipStarted` is the single source of truth for "audio is actually audible".
  // Everything that reflects the clip (progress bar + elapsed label) is anchored
  // to the moment the player reported playing, so the UI never runs ahead of
  // the music while a clip is still buffering.
  const audioStartRef = useRef<number | null>(null);

  const [elapsedDisplay, setElapsedDisplay] = useState('0:00');
  const [remainingDisplay, setRemainingDisplay] = useState(
    () => `-0:${((ROUND_DURATION_MS - CLIP_DURATION_MS) / 1000).toString().padStart(2, '0')}`
  );
  const [elapsedMs, setElapsedMs] = useState(0);
  const [guessTimeLeft, setGuessTimeLeft] = useState(
    (ROUND_DURATION_MS - CLIP_DURATION_MS) / 1000
  );
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Record the wall-clock instant the clip genuinely starts, once per round.
  useEffect(() => {
    if (clipStarted && audioStartRef.current === null) {
      // If playback skipped ahead to stay in sync, start the bar part-way.
      audioStartRef.current = Date.now() - getClipSkipMs();
    }
  }, [clipStarted, getClipSkipMs]);

  // The loader only spans the 3s clip; the trailing 5s is a separate timer.
  const isGuessPhase =
    roundState === 'playing' && elapsedMs >= CLIP_DURATION_MS;

  // Score animation
  const scoreScale = useSharedValue(1);
  const scoreAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scoreScale.value }],
  }));

  // Initialize the match from the active room.
  useEffect(() => {
    if (!roomId) {
      goHome();
      return;
    }
    initGame(roomId, isHost);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      // Leaving the screen any way (✕, Android back) mid-match tells the
      // opponent immediately; after game over the results screen takes over.
      if (!useGameStore.getState().gameOver) {
        useInviteStore.getState().cancelOutgoing();
        useGameStore.getState().leaveMatch();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  // ─── Host lobby: live status of a friend challenge ───────────────────
  const roomCode = useRoomStore((s) => s.roomCode);
  const outgoing = useInviteStore((s) => s.outgoing);
  const [lobbyNow, setLobbyNow] = useState(Date.now());
  useEffect(() => {
    if (outgoing?.status !== 'pending') return;
    const t = setInterval(() => setLobbyNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [outgoing?.status]);

  // Accepted, but their phone never made it into the room (no connection,
  // the room failed to load): say so instead of "joining…" forever.
  const opponentStatus = useGameStore((s) => s.opponentStatus);
  useEffect(() => {
    if (outgoing?.status !== 'accepted' || opponentStatus === 'connected') return;
    const id = outgoing.inviteId;
    const t = setTimeout(() => {
      const out = useInviteStore.getState().outgoing;
      if (out?.inviteId === id && out.status === 'accepted' && !useGameStore.getState().currentRound) {
        useInviteStore.setState({ outgoing: { ...out, status: 'error' } });
      }
    }, 25000);
    return () => clearTimeout(t);
  }, [outgoing?.status, outgoing?.inviteId, opponentStatus]);

  // Match started: the challenge did its job.
  useEffect(() => {
    if (currentRound && useInviteStore.getState().outgoing) {
      useInviteStore.setState({ outgoing: null });
    }
  }, [currentRound]);

  const lobby = (() => {
    const name = outgoing?.toName ?? 'your friend';
    const left = Math.max(0, (outgoing?.expiresAt ?? 0) - lobbyNow);
    const clock = `${Math.floor(left / 60000)}:${Math.floor((left % 60000) / 1000)
      .toString()
      .padStart(2, '0')}`;
    switch (outgoing?.status) {
      case 'pending':
        return { icon: 'send' as const, title: `Waiting for ${name}`, text: `Challenge sent · expires in ${clock}`, spinner: true };
      case 'accepted':
        return { icon: 'account-check-outline' as const, title: `${name} is joining…`, text: 'Get ready!', spinner: true };
      case 'declined':
        return { icon: 'account-cancel-outline' as const, title: `${name} declined`, text: 'Challenge someone else, or share your room code.', spinner: false };
      case 'error':
        return { icon: 'account-alert-outline' as const, title: `${name} couldn't join`, text: 'Their phone may have lost connection. Try again, or share your room code.', spinner: false };
      case 'expired':
        return { icon: 'timer-sand-empty' as const, title: `${name} didn't answer`, text: 'The challenge expired. Share your room code or try again.', spinner: false };
      default:
        return { icon: 'account-plus-outline' as const, title: 'Waiting for your opponent', text: 'Share your room code to get playing', spinner: true };
    }
  })();

  /**
   * ✕ / Back / Leave. Once the match has started, leaving is a forfeit, so
   * ask first. In the lobby (or once the match is decided) just go.
   */
  const requestExit = useCallback(async () => {
    const g = useGameStore.getState();
    const decided =
      g.gameOver || g.opponentStatus === 'left' || g.opponentStatus === 'ended';
    if (!g.currentRound || decided) {
      exitMatch();
      return;
    }
    const opponentAway = g.opponentStatus === 'reconnecting';
    const ok = await confirm({
      title: 'Leave this match?',
      message: opponentAway
        ? "Leaving now counts as a loss. Your opponent lost connection: if they don't come back within a minute, the win is yours."
        : 'It counts as a loss, and your rating will go down.',
      confirmLabel: 'Leave and lose',
      cancelLabel: opponentAway ? 'Wait for them' : 'Keep playing',
      destructive: true,
      icon: 'exit-outline',
    });
    if (!ok) return;
    await forfeitMatch();
    exitMatch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android's back button asks the same question instead of quietly leaving.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (useGameStore.getState().gameOver) return false;
      void requestExit();
      return true;
    });
    return () => sub.remove();
  }, [requestExit]);

  /** Leave mid-match: tell the opponent, drop the room, go home. */
  const exitMatch = useCallback(() => {
    // Read this BEFORE leaveMatch() clears it. (Reading it after meant a host
    // who left a started match kept its dead room on Home, and challenging
    // from there failed with "That room is no longer open".)
    const g = useGameStore.getState();
    const started = !!g.currentRound || g.gameOver || g.opponentStatus === 'left' || g.opponentStatus === 'ended';
    // A pending challenge must not let a friend join a dead room.
    useInviteStore.getState().cancelOutgoing();
    g.leaveMatch();
    // A match that already started can't be rejoined; the lobby keeps its
    // room so the host can still share the code. A guest has nothing to
    // come back to, so their copy of the host's room is dropped.
    if (started || !useRoomStore.getState().isHost) {
      useRoomStore.getState().resetRoom();
    }
    goHome();
  }, []);

  // Navigate to results when THIS match completes. Right after a previous
  // match, the store can still say "game over" for a moment before the new
  // match initialises; that stale flag used to jump straight to a 0–0
  // "draw" while the new match kept running unseen.
  const gameRoomId = useGameStore((s) => s.roomId);
  useEffect(() => {
    if (gameOver && roomId && gameRoomId === roomId) {
      router.replace('/results');
    }
  }, [gameOver, gameRoomId, roomId]);

  // Play the 3-second clip as soon as the round starts playing.
  useEffect(() => {
    if (roundState === 'playing') {
      // Aim at the shared, clock-synced start so both phones hear the same slice.
      playClip(getRoundStartAt());
    } else {
      stopClip();
    }
  }, [roundState, playClip, stopClip]);

  const handleAnswer = useCallback(
    (answer: string) => {
      if (roundState !== 'playing') return;
      submitAnswer(answer);
      scoreScale.value = withSequence(
        withSpring(1.3, { damping: 8 }),
        withSpring(1, { damping: 12 })
      );
    },
    [roundState, submitAnswer, scoreScale]
  );

  const handleTimeout = useCallback(() => {
    if (roundState !== 'playing') return;
    submitAnswer('');
  }, [roundState, submitAnswer]);

  // Elapsed / remaining time display during play. The clip progress (bar +
  // elapsed label) is anchored to when the audio actually started so it stays
  // in lockstep with the audible music; the trailing guess countdown stays on
  // the round's wall clock so round timing remains fair for both players.
  useEffect(() => {
    if (roundState === 'playing') {
      const roundAnchor = Date.now();
      audioStartRef.current = null;
      timerRef.current = setInterval(() => {
        // Clip progress — anchored to the real audio start.
        let elapsed = 0;
        if (audioStartRef.current != null) {
          elapsed = Date.now() - audioStartRef.current;
        }
        setElapsedMs(elapsed);
        const clipSecs = Math.floor(Math.min(elapsed, CLIP_DURATION_MS) / 1000);
        setElapsedDisplay(`0:${clipSecs.toString().padStart(2, '0')}`);

        // Guess countdown — anchored to the wall clock so it never stretches
        // when a client buffers slowly.
        const wallElapsed = Date.now() - roundAnchor;
        const guessSecs = Math.max(
          0,
          Math.ceil((ROUND_DURATION_MS - wallElapsed) / 1000)
        );
        setRemainingDisplay(`-0:${guessSecs.toString().padStart(2, '0')}`);
        setGuessTimeLeft(guessSecs);
        if (wallElapsed >= ROUND_DURATION_MS) {
          if (timerRef.current) clearInterval(timerRef.current);
          handleTimeout();
        }
      }, 100);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
      audioStartRef.current = null;
      setElapsedMs(0);
      setElapsedDisplay('0:00');
      const guessSecs = (ROUND_DURATION_MS - CLIP_DURATION_MS) / 1000;
      setRemainingDisplay(`-0:${guessSecs.toString().padStart(2, '0')}`);
      setGuessTimeLeft(guessSecs);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [roundState, handleTimeout]);

  // Once per round: say the outcome out loud for screen-reader users and
  // buzz the phone.
  const announcedRoundRef = useRef<number | null>(null);
  useEffect(() => {
    if (isCorrect === null || !currentRound) return;
    if (roundState !== 'answered' && roundState !== 'result') return;
    if (announcedRoundRef.current === currentRoundIndex) return;
    announcedRoundRef.current = currentRoundIndex;
    // A buzz you can feel: success for right, warning for wrong.
    if (isCorrect) haptic.success();
    else haptic.error();
    AccessibilityInfo.announceForAccessibility(
      isCorrect
        ? `Correct, plus ${pointsAwarded} points`
        : `Not this time. The answer was ${currentRound.correctAnswer}`
    );
  }, [isCorrect, roundState, currentRoundIndex, currentRound, pointsAwarded]);

  const getButtonState = (option: string): AnswerState => {
    if (roundState === 'playing' || roundState === 'countdown') return 'default';

    if (roundState === 'answered' || roundState === 'result') {
      if (!currentRound) return 'default';
      if (option === currentRound.correctAnswer) return 'correct';
      if (option === selectedAnswer && !isCorrect) return 'incorrect';
      return 'dimmed';
    }

    return 'default';
  };

  if (loading || !currentRound) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <ConnectionOverlay onExit={requestExit} />
        {error ? (
          <View style={styles.loadingBlock}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable style={styles.errorButton} onPress={exitMatch}>
              <Text style={styles.errorButtonText}>Back to Home</Text>
            </Pressable>
          </View>
        ) : (
          <Animated.View
            entering={FadeIn.duration(500)}
            style={styles.loadingBlock}
          >
            <View style={styles.loadingPulse}>
              <MaterialCommunityIcons
                name={
                  !isHost
                    ? 'headphones'
                    : lobby.icon
                }
                size={40}
                color={Colors.primary}
              />
            </View>
            <Text style={styles.loadingTitle}>
              {isHost ? lobby.title : 'Waiting for the host'}
            </Text>
            <Text style={styles.loadingText}>
              {loading
                ? 'Preparing the match...'
                : isHost
                  ? lobby.text
                  : 'The host will start the match soon...'}
            </Text>
            {lobby.spinner || !isHost ? (
              <ActivityIndicator size="small" color={Colors.primary} />
            ) : null}
            {isHost && roomCode ? (
              <View style={styles.lobbyCode}>
                <Text style={styles.lobbyCodeLabel}>ROOM CODE</Text>
                <Text style={styles.lobbyCodeText}>{roomCode}</Text>
              </View>
            ) : null}
            <Pressable onPress={exitMatch} hitSlop={8}>
              <View style={styles.errorButton}>
                <Text style={styles.errorButtonText}>
                  {isHost && (outgoing?.status === 'declined' || outgoing?.status === 'expired' || outgoing?.status === 'error')
                    ? 'Challenge someone else'
                    : 'Leave lobby'}
                </Text>
              </View>
            </Pressable>
          </Animated.View>
        )}
      </View>
    );
  }

  return (
    <Animated.View
      entering={FadeIn.duration(350)}
      style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
    >
      <ConnectionOverlay onExit={requestExit} />

      {/* Countdown Overlay */}
      {roundState === 'countdown' && (
        <View style={styles.countdownOverlay}>
          <Animated.View
            key={countdownValue}
            entering={ZoomIn.duration(400)}
          >
            <Text style={styles.countdownNumber}>{countdownValue}</Text>
          </Animated.View>
          <Text style={styles.countdownLabel}>Get Ready</Text>
        </View>
      )}

      {/* Header */}
      <Animated.View entering={FadeIn.delay(200)} style={styles.header}>
        <View style={styles.headerLeft}>
          <Pressable
            onPress={requestExit}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Leave match"
          >
            <Ionicons name="close" size={24} color={Colors.primary} />
          </Pressable>
          <Text
            style={styles.roundCounter}
            accessibilityLabel={`Round ${currentRoundIndex} of ${totalRounds}`}
          >
            {currentRoundIndex}/{totalRounds}
          </Text>
          <Pressable
            onPress={openHowToPlay}
            hitSlop={10}
            style={styles.helpButton}
            accessibilityRole="button"
            accessibilityLabel="How to play"
          >
            <Ionicons name="help-circle-outline" size={22} color={Colors.textSubtle} />
          </Pressable>
        </View>
        <Animated.View
          style={[styles.scoreContainer, scoreAnimStyle]}
          accessible
          accessibilityLabel={`Score: you ${playerScore}, opponent ${opponentScore}`}
        >
          <View style={styles.scoreBlock}>
            <Text style={styles.scoreLabel}>You</Text>
            <Text style={styles.scoreValue}>{playerScore}</Text>
          </View>
          <View style={styles.scoreDivider} />
          <View style={styles.scoreBlock}>
            <Text style={styles.scoreLabel}>Opponent</Text>
            <Text style={styles.scoreValueOpponent}>{opponentScore}</Text>
          </View>
        </Animated.View>
      </Animated.View>

      {/* Main Content */}
      <View
        style={[styles.content, styles.scrollContent]}
      >
        <View style={styles.cardContainer}>
          {/* Artist Card */}
          <Animated.View entering={FadeInDown.delay(300).duration(500)} style={{ flex: 1 }}>
            <GlassCard borderRadius={24} padding={24} style={{ flex: 1 }}>
              {/* Album Art + Guess Timer overlay */}
              <View style={styles.albumArtContainer}>
                {/* Placeholder stays underneath so the box is never blank
                    while the cover is still loading. */}
                <View style={styles.albumArtPlaceholder}>
                  <Image
                    source={INTERLUDE_MARK}
                    style={styles.albumArtLogo}
                    accessibilityIgnoresInvertColors
                    accessible={false}
                  />
                  {revealTrack && coverUrl && !coverLoaded ? (
                    <Text style={styles.albumArtHint}>Loading cover…</Text>
                  ) : null}
                </View>
                {revealTrack && coverUrl ? (
                  <Image
                    source={{ uri: coverUrl }}
                    style={[styles.albumArt, styles.albumArtOverlay, { opacity: coverLoaded ? 1 : 0 }]}
                    onLoad={() => setCoverLoaded(true)}
                  />
                ) : null}

                {/* Guess Timer — separate 5s countdown once the clip ends */}
                {isGuessPhase && (
                  <Animated.View
                    entering={FadeIn.duration(200)}
                    style={styles.guessTimerOverlay}
                  >
                    <Text key={guessTimeLeft} style={styles.guessTimerValue}>
                      {guessTimeLeft < 10
                        ? `0${guessTimeLeft}`
                        : guessTimeLeft}
                    </Text>
                    <Text style={styles.guessTimerLabel}>s</Text>
                  </Animated.View>
                )}
              </View>

              {/* Artist Info + Progress */}
              <View style={styles.trackInfo}>
                <View style={styles.trackInfoRow}>
                  <View style={styles.trackNameWrap}>
                    <Text style={styles.artistNameText}>
                      {revealTrack
                        ? (currentRound.track?.track_name ?? 'Playing')
                        : 'Guess the track'}
                    </Text>
                    {revealTrack ? (
                      <Text style={styles.artistSubText}>
                        Correct answer
                        {currentRound.track ? ` · ${previewCredit(currentRound.track)}` : ''}
                      </Text>
                    ) : null}
                  </View>
                  <MaterialCommunityIcons
                    name={roundState === 'playing' ? 'volume-high' : 'music-note'}
                    size={20}
                    color={Colors.textSubtle}
                  />
                </View>

                {/* Progress Bar */}
                <View style={styles.progressSection}>
                  <ProgressBar
                    duration={CLIP_DURATION_MS}
                    isActive={roundState === 'playing' && clipStarted}
                    height={4}
                  />
                  <View style={styles.timeLabels}>
                    <Text style={styles.timeText}>{elapsedDisplay}</Text>
                    <Text style={styles.timeText}>{remainingDisplay}</Text>
                  </View>
                </View>
              </View>
            </GlassCard>
          </Animated.View>

          {/* Answer Grid — 2x2 */}
          <Animated.View
            entering={FadeInDown.delay(450).duration(500)}
            style={styles.answerGrid}
          >
            <View style={styles.answerRow}>
              <AnswerButton
                label={currentRound.options[0]}
                state={getButtonState(currentRound.options[0])}
                onPress={() => handleAnswer(currentRound.options[0])}
                position={1}
                total={4}
                disabled={roundState !== 'playing'}
              />
              <AnswerButton
                label={currentRound.options[1]}
                state={getButtonState(currentRound.options[1])}
                onPress={() => handleAnswer(currentRound.options[1])}
                position={2}
                total={4}
                disabled={roundState !== 'playing'}
              />
            </View>
            <View style={styles.answerRow}>
              <AnswerButton
                label={currentRound.options[2]}
                state={getButtonState(currentRound.options[2])}
                onPress={() => handleAnswer(currentRound.options[2])}
                position={3}
                total={4}
                disabled={roundState !== 'playing'}
              />
              <AnswerButton
                label={currentRound.options[3]}
                state={getButtonState(currentRound.options[3])}
                onPress={() => handleAnswer(currentRound.options[3])}
                position={4}
                total={4}
                disabled={roundState !== 'playing'}
              />
            </View>
          </Animated.View>

          {/* Result Feedback */}
          {roundState === 'result' && (
            <Animated.View
              entering={FadeInDown.duration(300)}
              style={styles.resultFeedback}
            >
              <View
                style={[
                  styles.resultBadge,
                  {
                    backgroundColor: isCorrect
                      ? Colors.correctBg
                      : Colors.incorrectBg,
                    borderColor: isCorrect
                      ? Colors.correct
                      : Colors.incorrect,
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name={isCorrect ? 'check-circle' : 'close-circle'}
                  size={20}
                  color={isCorrect ? Colors.correct : Colors.incorrect}
                />
                <Text
                  style={[
                    styles.resultText,
                    { color: isCorrect ? Colors.correct : Colors.incorrect },
                  ]}
                >
                  {isCorrect
                    ? `+${pointsAwarded} pts`
                    : `Correct: ${currentRound.correctAnswer}`}
                </Text>
              </View>
            </Animated.View>
          )}

          {/* Waiting for opponent */}
          {roundState === 'answered' && (
            <Animated.View
              entering={FadeInDown.duration(300)}
              style={styles.resultFeedback}
            >
              <View style={styles.waitingBadge}>
                <ActivityIndicator size="small" color={Colors.textSubtle} />
                <Text style={styles.waitingText}>Waiting for opponent...</Text>
              </View>
            </Animated.View>
          )}
        </View>
      </View>
    </Animated.View>
  );
}

/**
 * Blocks the game with a clear message whenever the match can't safely go
 * on: the opponent dropped (paused), left (over), never showed up (guest in
 * a dead room), or this phone lost its own connection.
 */
function ConnectionOverlay({ onExit }: { onExit: () => void }) {
  const opponentStatus = useGameStore((s) => s.opponentStatus);
  const selfConnection = useGameStore((s) => s.selfConnection);
  const isHost = useGameStore((s) => s.isHost);
  const gameOver = useGameStore((s) => s.gameOver);
  if (gameOver) return null;

  const other = isHost ? 'Your opponent' : 'The host';
  let icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  let title: string;
  let body: string;
  let waiting = false;
  let action: string;

  if (opponentStatus === 'left') {
    icon = 'trophy-outline';
    title = `${other} left the match`;
    body = 'You win this one. Saving the result…';
    waiting = true;
    action = 'Back to Home';
  } else if (opponentStatus === 'ended') {
    icon = 'timer-off-outline';
    title = 'The match ended while you were away';
    body = `${other} couldn't reach you for over a minute, so it counts as a loss.`;
    action = 'Back to Home';
  } else if (selfConnection === 'reconnecting') {
    icon = 'wifi-off';
    title = "You're offline";
    body = "Reconnecting… The match will pick up when you're back.";
    waiting = true;
    action = 'Leave match';
  } else if (opponentStatus === 'reconnecting') {
    icon = 'access-point-network-off';
    title = `${other} lost connection`;
    body = "The game is paused until they're back.";
    waiting = true;
    action = 'Leave match';
  } else if (opponentStatus === 'absent') {
    // Not final: clears as soon as the host opens the game screen.
    icon = 'door-closed';
    title = "The host hasn't opened the room yet";
    body = "They may still be on the home screen, or they've left. Keep waiting or leave.";
    waiting = true;
    action = 'Leave';
  } else {
    return null;
  }

  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(200)}
      style={styles.connectionOverlay}
    >
      <View style={styles.connectionCard}>
        <View style={styles.loadingPulse}>
          <MaterialCommunityIcons name={icon} size={36} color={Colors.primary} />
        </View>
        <Text style={styles.loadingTitle}>{title}</Text>
        <Text style={styles.loadingText}>{body}</Text>
        {waiting ? <ActivityIndicator size="small" color={Colors.primary} /> : null}
        <Pressable style={styles.errorButton} onPress={onExit}>
          <Text style={styles.errorButtonText}>{action}</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  helpButton: {
    marginLeft: 6,
    padding: 4,
  },
  screen: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  lobbyCode: {
    alignItems: 'center',
    gap: 2,
    marginTop: Spacing.sm,
  },
  lobbyCodeLabel: {
    fontFamily: 'Inter-Bold',
    fontSize: 10,
    letterSpacing: 1.5,
    color: Colors.textSubtle,
  },
  lobbyCodeText: {
    fontFamily: 'Inter-Bold',
    fontSize: 24,
    letterSpacing: 6,
    color: Colors.primary,
  },
  connectionOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 200,
    elevation: 200,
    backgroundColor: 'rgba(0,0,0,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.containerPadding,
  },
  connectionCard: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.xl,
    paddingHorizontal: Spacing.lg,
    borderRadius: BorderRadius.lg,
    backgroundColor: Colors.surfaceContainerLow,
  },
  loadingBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.containerPadding,
  },
  loadingPulse: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingTitle: {
    color: Colors.primary,
    fontFamily: 'Inter-Bold',
    fontSize: 18,
    textAlign: 'center',
  },
  loadingText: {
    color: Colors.textSubtle,
    fontFamily: 'Inter',
    fontSize: 15,
    textAlign: 'center',
  },
  errorText: {
    color: Colors.incorrect,
    fontFamily: 'Inter-Bold',
    fontSize: 16,
    textAlign: 'center',
  },
  errorButton: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: BorderRadius.full,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  errorButtonText: {
    fontFamily: 'Inter-Bold',
    fontSize: 14,
    color: Colors.primary,
  },

  // Countdown
  countdownOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 100,
    backgroundColor: 'rgba(10, 10, 10, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownNumber: {
    fontFamily: 'Inter-Bold',
    fontSize: 96,
    color: Colors.primary,
    textAlign: 'center',
  },
  countdownLabel: {
    fontFamily: 'Inter',
    fontSize: 18,
    color: Colors.textSubtle,
    marginTop: 8,
  },

  // Header
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.containerPadding,
    paddingVertical: Spacing.md,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundCounter: {
    fontFamily: 'Inter-Bold',
    fontSize: 24,
    color: Colors.primary,
    letterSpacing: -0.5,
  },
  scoreContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: BorderRadius.lg,
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 12,
  },
  scoreBlock: {
    alignItems: 'center',
  },
  scoreLabel: {
    fontFamily: 'Inter',
    fontSize: 10,
    color: Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  scoreValue: {
    fontFamily: 'Inter-Bold',
    fontSize: 18,
    color: Colors.primary,
  },
  scoreValueOpponent: {
    fontFamily: 'Inter-Bold',
    fontSize: 18,
    color: Colors.textSubtle,
  },
  scoreDivider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },

  // Content
  content: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.containerPadding,
    paddingBottom: Spacing.lg,
  },
  cardContainer: {
    gap: Spacing.md,
    flex: 1,
  },

  // Album Art
  albumArtContainer: {
    width: '100%',
    flex: 1,
    minHeight: 120,
    borderRadius: BorderRadius.md,
    overflow: 'hidden',
    backgroundColor: Colors.surfaceContainerLow,
    marginBottom: Spacing.lg,
  },
  albumArt: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  albumArtOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  albumArtPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surfaceContainerLow,
    gap: Spacing.sm,
  },
  albumArtLogo: {
    // The mark fills ~60% of its square image, so this reads as ~84px.
    width: 140,
    height: 140,
    opacity: 0.9,
  },
  albumArtHint: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.textSubtle,
    marginTop: Spacing.sm,
  },

  // Track Info
  trackInfo: {
    gap: Spacing.sm,
  },
  trackInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  trackNameWrap: {
    flex: 1,
    marginRight: Spacing.sm,
  },
  artistNameText: {
    fontFamily: 'PlayfairDisplay',
    fontSize: 22,
    color: Colors.primary,
  },
  artistSubText: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.textSubtle,
    marginTop: 2,
  },

  // Progress
  progressSection: {
    gap: 6,
    marginTop: Spacing.md,
  },
  timeLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  timeText: {
    fontFamily: 'Inter',
    fontSize: 10,
    color: Colors.textMuted,
  },

  // Guess Timer (overlaid on the album art so the answer grid never shifts)
  guessTimerOverlay: {
    position: 'absolute',
    top: Spacing.md,
    right: Spacing.md,
    flexDirection: 'row',
    alignItems: 'baseline',
    backgroundColor: 'rgba(10, 10, 10, 0.82)',
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 4,
  },
  guessTimerValue: {
    fontFamily: 'Inter-Bold',
    fontSize: 26,
    color: Colors.primary,
    minWidth: 32,
    textAlign: 'center',
  },
  guessTimerLabel: {
    fontFamily: 'Inter',
    fontSize: 12,
    color: Colors.textSubtle,
  },

  // Answer Grid
  answerGrid: {
    gap: Spacing.gutter,
  },
  answerRow: {
    flexDirection: 'row',
    gap: Spacing.gutter,
  },

  // Result Feedback
  resultFeedback: {
    alignItems: 'center',
  },
  resultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
  },
  resultText: {
    fontFamily: 'Inter-Bold',
    fontSize: 14,
  },
  waitingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: BorderRadius.full,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  waitingText: {
    fontFamily: 'Inter',
    fontSize: 13,
    color: Colors.textSubtle,
  },
});
