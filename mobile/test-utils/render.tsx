import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { act, render } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RootNavigator } from '../src/navigation/RootNavigator';
import type { RootStackParamList } from '../src/navigation/types';
import { SessionProvider, SessionState } from '../src/session';

export const navRef = createNavigationContainerRef<RootStackParamList>();

/** Renders the real navigator (all real screens) with the API mocked by the test file. */
export function renderApp(session: SessionState = 'signedIn') {
  return render(
    <SafeAreaProvider>
      <SessionProvider initial={session}>
        <NavigationContainer ref={navRef}>
          <RootNavigator />
        </NavigationContainer>
      </SessionProvider>
    </SafeAreaProvider>,
  );
}

/** Renders the app signed in, then opens one screen with its params. */
export async function renderScreen<K extends keyof RootStackParamList>(name: K, ...params: undefined extends RootStackParamList[K] ? [RootStackParamList[K]?] : [RootStackParamList[K]]) {
  const r = renderApp('signedIn');
  await act(async () => {
    (navRef.navigate as (n: K, p?: RootStackParamList[K]) => void)(name, params[0]);
  });
  return r;
}

export const currentRoute = () => navRef.getCurrentRoute();
