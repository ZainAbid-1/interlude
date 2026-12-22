import React from 'react';
import {
  Pressable,
  Text,
  StyleSheet,
  ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Colors, BorderRadius } from '../constants/theme';

type AnswerState = 'default' | 'selected' | 'correct' | 'incorrect' | 'dimmed';

interface AnswerButtonProps {
  label: string;
  state: AnswerState;
  onPress: () => void;
  disabled?: boolean;
  /** Position among the options (1-based), read out by screen readers. */
  position?: number;
  total?: number;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * Glass-styled answer button with press animation and state-based coloring.
 */
export function AnswerButton({
  label,
  state,
  onPress,
  disabled = false,
  position,
  total,
}: AnswerButtonProps) {
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = () => {
    scale.value = withSpring(0.95, { damping: 15, stiffness: 300 });
  };

  const handlePressOut = () => {
    scale.value = withSpring(1, { damping: 15, stiffness: 300 });
  };

  const stateStyles = getStateStyles(state);

  // Right/wrong is shown by a shape as well as a colour, so colour-blind
  // players can still tell them apart.
  const mark =
    state === 'correct' ? 'check-circle' : state === 'incorrect' ? 'close-circle' : null;

  // What a screen reader says for this button.
  const where = position && total ? `Option ${position} of ${total}: ` : '';
  const verdict =
    state === 'correct' ? '. Correct answer' : state === 'incorrect' ? '. Your answer, wrong' : '';

  return (
    <AnimatedPressable
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={disabled}
      style={[animatedStyle, styles.wrapper]}
      accessibilityRole="button"
      accessibilityLabel={`${where}${label}${verdict}`}
      accessibilityState={{ disabled }}
    >
      <BlurView
        intensity={30}
        tint="dark"
        style={[StyleSheet.absoluteFill, { borderRadius: BorderRadius.lg }]}
      />
      <Animated.View
        style={[
          styles.button,
          stateStyles.container,
        ]}
      >
        <Text
          style={[styles.label, stateStyles.text]}
          numberOfLines={3}
          adjustsFontSizeToFit
          minimumFontScale={0.6}
        >
          {label}
        </Text>
        {mark ? (
          <MaterialCommunityIcons
            name={mark}
            size={20}
            color={stateStyles.text.color}
            style={styles.mark}
          />
        ) : null}
      </Animated.View>
    </AnimatedPressable>
  );
}

function getStateStyles(state: AnswerState): {
  container: ViewStyle;
  text: { color: string };
} {
  switch (state) {
    case 'correct':
      return {
        container: {
          backgroundColor: Colors.correctBg,
          borderColor: Colors.correct,
        },
        text: { color: Colors.correct },
      };
    case 'incorrect':
      return {
        container: {
          backgroundColor: Colors.incorrectBg,
          borderColor: Colors.incorrect,
        },
        text: { color: Colors.incorrect },
      };
    case 'selected':
      return {
        container: {
          backgroundColor: 'rgba(255, 255, 255, 0.2)',
          borderColor: '#ffffff',
        },
        text: { color: '#ffffff' },
      };
    case 'dimmed':
      return {
        container: {
          backgroundColor: Colors.glassBg,
          borderColor: Colors.glassBorder,
          opacity: 0.7,
        },
        text: { color: Colors.textMuted },
      };
    default:
      return {
        container: {
          backgroundColor: Colors.surfaceContainer,
          borderColor: 'rgba(255, 255, 255, 0.28)',
        },
        text: { color: '#ffffff' },
      };
  }
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
  },
  button: {
    flexGrow: 1,
    paddingVertical: 22,
    paddingHorizontal: 16,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 70,
  },
  mark: {
    position: 'absolute',
    top: 8,
    right: 8,
  },
  label: {
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: '500',
    textAlign: 'center',
  },
});
