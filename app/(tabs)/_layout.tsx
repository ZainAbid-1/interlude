import React from 'react';
import { Tabs, Redirect } from 'expo-router';
import { useAuthStore } from '../../store/authStore';
import { View, StyleSheet } from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import { Colors, Spacing } from '../../constants/theme';

/**
 * Custom tab bar matching the Stitch reference:
 * - Blurred dark background
 * - Active tab: icon in a white pill, white name
 * - Inactive tabs: lighter icon and name
 */
export default function TabLayout() {
  // Everyone needs a unique @username before using the app (friends search
  // relies on it). Exactly null = not picked yet; undefined = the server
  // isn't set up for usernames, so don't block on a picker that can't save.
  const profile = useAuthStore((s) => s.profile);
  const insets = useSafeAreaInsets();
  // Clear of Android's own back / home / recents buttons where it has them.
  const bottom = Math.max(20, insets.bottom + 4);
  if (profile && profile.username === null) {
    return <Redirect href="/username" />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: [styles.tabBar, { height: 68 + bottom, paddingBottom: bottom }],
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.tabInactive,
        tabBarLabelPosition: 'below-icon',
        tabBarLabelStyle: styles.label,
        // The bar has a fixed height; screens grow their own text instead.
        tabBarAllowFontScaling: false,
        tabBarBackground: () => (
          <BlurView
            intensity={80}
            tint="dark"
            style={[StyleSheet.absoluteFill, styles.tabBarBlur]}
          />
        ),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Play',
          tabBarIcon: ({ focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <MaterialCommunityIcons
                name="music-note"
                size={24}
                color={focused ? Colors.background : Colors.tabInactive}
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="leaderboard"
        options={{
          title: 'Ranks',
          tabBarIcon: ({ focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <MaterialCommunityIcons
                name="trophy-outline"
                size={24}
                color={focused ? Colors.background : Colors.tabInactive}
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="friends"
        options={{
          title: 'Friends',
          tabBarIcon: ({ focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <Ionicons
                name="people-outline"
                size={24}
                color={focused ? Colors.background : Colors.tabInactive}
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <Ionicons
                name="settings-outline"
                size={24}
                color={focused ? Colors.background : Colors.tabInactive}
              />
            </View>
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'transparent',
    borderTopWidth: 1,
    borderTopColor: Colors.tabBarBorder,
    elevation: 0,
    paddingTop: 8,
  },
  tabBarBlur: {
    backgroundColor: Colors.tabBarBg,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
  },
  iconContainer: {
    width: 60,
    height: 34,
    borderRadius: 17,
    // Android can draw the highlight square unless it is clipped.
    overflow: 'hidden',
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: 'Inter-Bold',
    fontSize: 12,
    marginTop: 3,
  },
  iconContainerActive: {
    backgroundColor: Colors.primary,
  },
});
