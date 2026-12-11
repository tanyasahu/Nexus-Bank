import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { AccountSummary, api, PinChallenge, PinState } from '../api/upi';
import { Icon } from '../components/Icon';
import { Button, Header, Input, Label, Loading, Notice, Screen } from '../components/ui';
import { accountLabel, parseExpiry, pinProblem } from '../lib/format';
import type { RootScreenProps } from '../navigation/types';
import { useLoad, useSession } from '../session';
import { colors, radii } from '../theme/tokens';

type Step = 'card' | 'otp' | 'pin' | 'done';
const STEPS: { step: Step; label: string }[] = [
  { step: 'card', label: 'Debit card' },
  { step: 'otp', label: 'OTP' },
  { step: 'pin', label: 'New PIN' },
];
const STATE_TEXT: Record<PinState, string> = { NOT_SET: 'UPI PIN not set yet', ACTIVE: 'UPI PIN set', LOCKED: 'UPI PIN locked' };
const WEAK = 'Choose a PIN that isn’t all the same digit or a straight sequence.';

/**
 * Artboard "10 · Set UPI PIN" (BR §3.2): debit card check → OTP (simulated,
 * sandbox code shown) → new PIN twice. OTP and PIN stay in memory only until sent.
 */
export function SetPinScreen({ navigation, route }: RootScreenProps<'SetPin'>) {
  const { handleAuthError } = useSession();
  const { data, error: loadError } = useLoad(async () => {
    const [overview, pins] = await Promise.all([api.overview(), api.pinStatus()]);
    return { accounts: overview.accounts.filter((a) => a.status === 'ACTIVE'), pins };
  });
  const [step, setStep] = useState<Step>('card');
  const [accountId, setAccountId] = useState<string | null>(route.params?.accountId ?? null);
  const [picking, setPicking] = useState(false);
  const [last4, setLast4] = useState('');
  const [expiry, setExpiry] = useState('');
  const [challenge, setChallenge] = useState<PinChallenge | null>(null);
  const [otp, setOtp] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!data) {
    return (
      <Screen>
        <Header title="Set UPI PIN" onBack={() => navigation.goBack()} />
        {loadError ? (
          <View style={st.pad}>
            <Notice kind="error">{loadError.message}</Notice>
          </View>
        ) : (
          <Loading />
        )}
      </Screen>
    );
  }

  const account: AccountSummary | undefined = data.accounts.find((a) => a.id === accountId) ?? data.accounts.find((a) => a.isPrimary) ?? data.accounts[0];
  const stateOf = (a: AccountSummary): PinState => data.pins.find((p) => p.accountId === a.id)?.state ?? 'NOT_SET';
  const exp = parseExpiry(expiry);

  const fail = (e: unknown) => {
    if (handleAuthError(e)) return null;
    const err = e instanceof ApiError ? e : new ApiError(0, undefined, String(e));
    setError(err.message);
    return err;
  };

  const start = async () => {
    if (!account || !/^\d{4}$/.test(last4) || !exp) return;
    setBusy(true);
    setError(null);
    try {
      setChallenge(await api.pinStart({ accountId: account.id, cardLast4: last4, expiryMonth: exp.month, expiryYear: exp.year }));
      setOtp('');
      setStep('otp');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const setNewPin = async () => {
    if (!challenge) return;
    setError(null);
    if (pinProblem(pin) === 'WEAK') return setError(WEAK);
    if (pin !== confirm) return setError('The two PINs don’t match.');
    setBusy(true);
    try {
      await api.pinSet({ challengeId: challenge.challengeId, otp, pin });
      setOtp('');
      setPin('');
      setConfirm('');
      setChallenge(null);
      setStep('done');
    } catch (e) {
      const err = fail(e);
      setPin('');
      setConfirm('');
      if (err?.code === 'OTP_INVALID') {
        setOtp('');
        setStep(err.message.startsWith('Too many') ? 'card' : 'otp');
      } else if (err?.status === 404) {
        setStep('card');
      }
    } finally {
      setBusy(false);
    }
  };

  const current = STEPS.findIndex((x) => x.step === step);

  return (
    <Screen>
      <Header title="Set UPI PIN" onBack={() => navigation.goBack()} />
      <View style={st.form}>
        {step !== 'done' ? (
          <View style={st.steps} accessibilityLabel="Steps">
            {STEPS.map((x, i) => (
              <View key={x.step} style={st.stepItem}>
                <View style={[st.bar, i <= current ? st.barOn : null]} />
                <Text style={[st.stepLabel, i === current ? st.stepLabelOn : null]}>{x.label}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {step === 'card' && account ? (
          <>
            <View style={st.field}>
              <Text style={st.label}>Account</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Account ${accountLabel(account)}`} onPress={() => setPicking(!picking)} style={st.picker}>
                <View style={st.flex}>
                  <Text style={st.accountName}>{accountLabel(account)}</Text>
                  <Text style={st.accountSub}>{STATE_TEXT[stateOf(account)]}</Text>
                </View>
                <Icon name="chevronDown" size={18} color={colors.textSecondary} />
              </Pressable>
              {picking
                ? data.accounts
                    .filter((a) => a.id !== account.id)
                    .map((a) => (
                      <Pressable
                        key={a.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Account ${accountLabel(a)}`}
                        onPress={() => {
                          setAccountId(a.id);
                          setPicking(false);
                        }}
                        style={st.picker}
                      >
                        <View style={st.flex}>
                          <Text style={st.accountName}>{accountLabel(a)}</Text>
                          <Text style={st.accountSub}>{STATE_TEXT[stateOf(a)]}</Text>
                        </View>
                      </Pressable>
                    ))
                : null}
            </View>
            <Text style={st.text}>Enter the details of the debit card linked to this account. We use them only to confirm it's you.</Text>
            <View style={st.field}>
              <Label>Last 4 digits of debit card</Label>
              <View style={st.cardBox}>
                <Text style={st.mask}>•••• •••• ••••</Text>
                <Input testID="pin-last4" accessibilityLabel="Last 4 digits of debit card" value={last4} onChangeText={(v) => setLast4(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={4} style={st.last4} />
              </View>
            </View>
            <View style={st.field}>
              <Label>Expiry (MM/YY)</Label>
              <Input testID="pin-expiry" accessibilityLabel="Expiry (MM/YY)" value={expiry} onChangeText={setExpiry} keyboardType="number-pad" maxLength={5} placeholder="MM/YY" style={st.expiry} />
            </View>
            <View style={st.info}>
              <Text style={st.infoText}>
                For 24 hours after setting a new UPI PIN, you can send up to <Text style={st.strong}>₹5,000</Text> by UPI from this account. This keeps you safe if someone else changed it.
              </Text>
            </View>
            <View style={st.bottom}>
              {error ? <Notice kind="error">{error}</Notice> : null}
              <Button title="Send OTP" onPress={start} loading={busy} disabled={!/^\d{4}$/.test(last4) || !exp} testID="pin-send-otp" />
            </View>
          </>
        ) : null}

        {step === 'otp' && challenge ? (
          <>
            <View style={st.field}>
              <Label>OTP</Label>
              <Input testID="pin-otp" accessibilityLabel="OTP" value={otp} onChangeText={(v) => setOtp(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6} />
            </View>
            {challenge.devOtp ? (
              <Notice kind="info" testID="sandbox-code">
                Sandbox code: {challenge.devOtp}
              </Notice>
            ) : null}
            <View style={st.bottom}>
              {error ? <Notice kind="error">{error}</Notice> : null}
              <Button
                title="Continue"
                onPress={() => {
                  setError(null);
                  setStep('pin');
                }}
                disabled={!/^\d{6}$/.test(otp)}
                testID="pin-otp-continue"
              />
            </View>
          </>
        ) : null}

        {step === 'pin' ? (
          <>
            <View style={st.field}>
              <Label>New UPI PIN</Label>
              <Input testID="pin-new" accessibilityLabel="New UPI PIN" value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6} secureTextEntry />
            </View>
            <View style={st.field}>
              <Label>Confirm UPI PIN</Label>
              <Input testID="pin-confirm" accessibilityLabel="Confirm UPI PIN" value={confirm} onChangeText={(v) => setConfirm(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6} secureTextEntry />
            </View>
            <Text style={st.text}>Never share your UPI PIN</Text>
            <View style={st.bottom}>
              {error ? <Notice kind="error">{error}</Notice> : null}
              <Button title="Set UPI PIN" onPress={setNewPin} loading={busy} disabled={pin.length !== 6 || confirm.length !== 6} testID="pin-submit" />
            </View>
          </>
        ) : null}

        {step === 'done' ? (
          <>
            <Notice kind="success" testID="pin-done">
              UPI PIN set. For 24 hours after setting a new UPI PIN, you can send up to ₹5,000 by UPI from this account.
            </Notice>
            <View style={st.bottom}>
              <Button title="Done" onPress={() => navigation.goBack()} />
            </View>
          </>
        ) : null}
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: 16 },
  form: { flex: 1, gap: 18, paddingTop: 4, paddingHorizontal: 16, paddingBottom: 20 },
  steps: { flexDirection: 'row', gap: 6 },
  stepItem: { flex: 1, gap: 6 },
  bar: { height: 4, borderRadius: 2, backgroundColor: colors.inputBorder },
  barOn: { backgroundColor: colors.primary },
  stepLabel: { fontSize: 12, color: colors.textSecondary },
  stepLabelOn: { fontWeight: '600', color: colors.primaryDark },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: colors.text },
  picker: {
    minHeight: 56,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    paddingLeft: 14,
    paddingRight: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  accountName: { fontSize: 15, fontWeight: '600', color: colors.text },
  accountSub: { fontSize: 13, color: colors.textSecondary },
  text: { fontSize: 14, color: colors.textSecondary, lineHeight: 21 },
  cardBox: {
    height: 52,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    gap: 8,
  },
  mask: { fontSize: 16, color: colors.placeholder, letterSpacing: 1.6 },
  last4: { flex: 1, borderWidth: 0, height: 50, paddingHorizontal: 0, fontWeight: '600', letterSpacing: 1.6, backgroundColor: 'transparent' },
  expiry: { width: 140 },
  info: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, paddingVertical: 12, paddingHorizontal: 14 },
  infoText: { fontSize: 13, color: colors.textSecondary, lineHeight: 19.5 },
  strong: { fontWeight: '600', color: colors.text },
  bottom: { marginTop: 'auto', gap: 10 },
});
