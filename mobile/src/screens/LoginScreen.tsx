import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { Icon } from '../components/Icon';
import { Button, Input, Label, Notice, Screen } from '../components/ui';
import { WEB_URL } from '../config';
import { useSession } from '../session';
import { colors, radii } from '../theme/tokens';

/** Artboard "1 · Sign in". Uses the existing POST /auth/login; nothing is stored on the device. */
export function LoginScreen() {
  const { signIn } = useSession();
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!id.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      await signIn(id.trim(), password);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Screen style={st.page}>
      <View style={st.brand}>
        <View style={st.logo}>
          <Text style={st.logoText}>N</Text>
        </View>
        <Text style={st.brandName}>NEXUS BANK</Text>
      </View>

      <View style={st.intro}>
        <Text accessibilityRole="header" style={st.h1}>
          Sign in
        </Text>
        <Text style={st.lead}>Banking that's easy to read and easy to trust. Pay anyone by UPI in seconds.</Text>
      </View>

      <View style={st.form}>
        <View style={st.field}>
          <Label>Customer ID or mobile number</Label>
          <Input
            testID="login-id"
            accessibilityLabel="Customer ID or mobile number"
            value={id}
            onChangeText={setId}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
          />
        </View>
        <View style={st.field}>
          <Label>Password</Label>
          <View style={st.password}>
            <Input
              testID="login-password"
              accessibilityLabel="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!show}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="password"
              style={st.passwordInput}
              onSubmitEditing={submit}
            />
            <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} onPress={() => setShow(!show)} style={st.eye}>
              <Icon name="eye" size={20} color={colors.textSecondary} strokeWidth={1.8} />
            </Pressable>
          </View>
        </View>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <Button title="Sign in" onPress={submit} loading={busy} disabled={!id.trim() || !password} testID="login-submit" />
        <Button title="Forgot password?" kind="link" onPress={() => Linking.openURL(`${WEB_URL}/forgot-password`)} style={st.center} />
      </View>

      <View style={st.footer}>
        <View style={st.safety}>
          <Icon name="shield" size={20} color={colors.primaryDark} strokeWidth={1.8} />
          <Text style={st.safetyText}>Stay safe: NEXUS BANK will never ask for your PIN, OTP or password by phone, SMS or email.</Text>
        </View>
        <Text style={st.newTo}>
          New to NEXUS?{' '}
          <Text accessibilityRole="link" style={st.openLink} onPress={() => Linking.openURL(`${WEB_URL}/register`)}>
            Open an account
          </Text>
        </Text>
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { paddingTop: 32, paddingHorizontal: 20, paddingBottom: 24, gap: 24 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 40, height: 40, borderRadius: radii.lg, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  logoText: { color: colors.white, fontSize: 15, fontWeight: '700' },
  brandName: { fontSize: 18, fontWeight: '700', letterSpacing: 0.36, color: colors.text },
  intro: { gap: 8 },
  h1: { fontSize: 26, fontWeight: '600', letterSpacing: -0.26, color: colors.text },
  lead: { fontSize: 15, color: colors.textSecondary, lineHeight: 22.5 },
  form: { gap: 16 },
  field: { gap: 6 },
  password: { flexDirection: 'row', alignItems: 'center' },
  passwordInput: { flex: 1, paddingRight: 52 },
  eye: { position: 'absolute', right: 6, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  center: { alignSelf: 'center', paddingHorizontal: 8 },
  footer: { marginTop: 'auto', gap: 12 },
  safety: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    gap: 10,
  },
  safetyText: { flex: 1, fontSize: 13, color: colors.textSecondary, lineHeight: 19.5 },
  newTo: { textAlign: 'center', fontSize: 14, color: colors.textSecondary },
  openLink: { fontWeight: '600', color: colors.primary },
});
