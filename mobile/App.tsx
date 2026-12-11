import { NavigationContainer } from '@react-navigation/native';
import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RootNavigator } from './src/navigation/RootNavigator';
import { SessionProvider, SessionState } from './src/session';
import { colors } from './src/theme/tokens';

/** NEXUS UPI (Module 08, ADR-0042). Sandbox only: the backend is the whole "UPI network" (ADR-0043). */
export default function App({ initialSession }: { initialSession?: SessionState }) {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <SessionProvider initial={initialSession}>
        <NavigationContainer>
          <RootNavigator />
        </NavigationContainer>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
