import { router } from 'expo-router';

type TabsPath = '/(tabs)' | '/(tabs)/friends';

/**
 * Goes back to the tabs that are already open (or opens them if there are
 * none). Never use replace('/') or navigate() for this from a screen above
 * the tabs: that adds a second copy of every tab, one more after each match,
 * until the phone runs out of memory.
 */
export function goHome(path: TabsPath = '/(tabs)', params?: Record<string, string>) {
  router.dismissTo(params ? { pathname: path, params } : path);
}
