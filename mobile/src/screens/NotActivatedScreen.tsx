import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Button, Screen } from '../components/ui';
import { WEB_URL } from '../config';
import { useSession } from '../session';
import { colors } from '../theme/tokens';

/**
 * Shown when the backend answers 403 "not activated" (ADR-0003, BR §2): UPI is
 * for activated customers only, so the customer finishes onboarding on the web.
 */
export function NotActivatedScreen() {
  const { signOut } = useSession();
  return (
    <Screen style={st.page}>
      <Text accessibilityRole="header" style={st.h1}>
        Finish opening your account
      </Text>
      <Text style={st.body}>
        UPI is available once your account is active. Please finish your onboarding steps on the NEXUS BANK website, then sign in again here.
      </Text>
      <View style={st.actions}>
        <Button title="Continue on the web" onPress={() => Linking.openURL(`${WEB_URL}/onboarding`)} />
        <Button title="Sign out" kind="secondary" onPress={signOut} />
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { padding: 20, paddingTop: 48, gap: 16 },
  h1: { fontSize: 22, fontWeight: '600', color: colors.text },
  body: { fontSize: 15, lineHeight: 22.5, color: colors.textSecondary },
  actions: { marginTop: 'auto', gap: 10 },
});
