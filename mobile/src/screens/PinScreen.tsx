import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError } from '../api/client';
import { api } from '../api/upi';
import { Icon } from '../components/Icon';
import { useCountdown } from '../lib/countdown';
import { attemptKey } from '../lib/idempotency';
import { formatRupees } from '../lib/money';
import type { RootScreenProps } from '../navigation/types';
import { useSession } from '../session';
import { colors, radii } from '../theme/tokens';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const EXPIRED_MESSAGE = 'This payment timed out. Please start again.';

/**
 * Artboard "4 · Enter UPI PIN". The PIN lives only in this component's state
 * while it is typed, is sent once, then cleared. It is never stored or logged.
 */
export function PinScreen({ navigation, route }: RootScreenProps<'Pin'>) {
  const ctx = route.params;
  const { handleAuthError } = useSession();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // One key per PIN attempt; a network retry of the same attempt reuses it.
  const key = useRef(attemptKey()).current;

  const left = useCountdown(ctx.pinExpiresInSeconds);
  const expired = !!left && left.secondsLeft === 0;

  const press = (d: string) => {
    if (busy || expired) return;
    setMessage(null);
    setPin((p) => (p.length < 6 ? p + d : p));
  };

  const showResult = async () => {
    const receipt = await api.payment(ctx.paymentId);
    navigation.replace('Result', { receipt, context: ctx });
  };

  const submit = async () => {
    if (pin.length !== 6 || busy) return;
    const entered = pin;
    setPin('');
    setBusy(true);
    try {
      const receipt = await api.authorize(ctx.paymentId, entered, key.current());
      navigation.replace('Result', { receipt, context: ctx });
      return;
    } catch (e) {
      if (handleAuthError(e)) return;
      const err = e instanceof ApiError ? e : new ApiError(0, undefined, String(e));
      if (err.code === 'NETWORK') {
        setMessage(err.message); // same attempt: the key is kept for the retry
      } else if (err.code === 'UPI_PIN_INVALID') {
        key.next();
        setMessage(err.message);
      } else {
        key.next();
        try {
          const r = await api.payment(ctx.paymentId);
          if (r.status !== 'AWAITING_PIN') {
            navigation.replace('Result', { receipt: r, context: ctx });
            return;
          }
        } catch {
          // fall through to the message
        }
        setMessage(err.code === 'UPI_PIN_EXPIRED' ? EXPIRED_MESSAGE : err.message);
      }
    }
    setBusy(false);
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await api.cancelPayment(ctx.paymentId);
    } catch (e) {
      if (handleAuthError(e)) return;
    }
    navigation.popToTop();
  };

  return (
    <SafeAreaView style={st.page} edges={['top', 'bottom']}>
      <View style={st.top}>
        <Text style={st.overline}>Paying</Text>
        <Text style={st.payee}>{ctx.payeeName}</Text>
        <Text style={st.amount}>{formatRupees(ctx.amountPaise, { always: true })}</Text>
        <Text style={st.from}>From {[ctx.fromLabel, ctx.payerHandle].filter(Boolean).join(' · ')}</Text>
      </View>

      <View style={st.sheet}>
        <Text style={st.title}>Enter 6-digit UPI PIN</Text>
        <View accessible accessibilityRole="image" accessibilityLabel={`${pin.length} of 6 digits entered`} style={st.dots} testID="pin-dots">
          {Array.from({ length: 6 }, (_, i) => (
            <View key={i} style={[st.dot, i < pin.length ? st.dotOn : st.dotOff]} />
          ))}
        </View>
        {message ? (
          <Text accessibilityRole="alert" style={st.error} testID="pin-message">
            {message}
          </Text>
        ) : null}
        {expired && !message ? (
          <Text accessibilityRole="alert" style={st.error}>
            {EXPIRED_MESSAGE}
          </Text>
        ) : (
          <Text style={st.expiry}>{left ? `Expires in ${left.text} · Never share your UPI PIN` : 'Never share your UPI PIN'}</Text>
        )}

        <View style={st.pad}>
          {KEYS.map((k) => (
            <Key key={k} label={k} onPress={() => press(k)} disabled={busy || expired} />
          ))}
          <Pressable accessibilityRole="button" accessibilityLabel="Delete digit" onPress={() => setPin((p) => p.slice(0, -1))} style={[st.key, st.keyPlain]}>
            <Icon name="backspace" size={26} color={colors.text} strokeWidth={1.8} />
          </Pressable>
          <Key label="0" onPress={() => press('0')} disabled={busy || expired} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pay"
            accessibilityState={{ disabled: pin.length !== 6 || busy || expired, busy }}
            disabled={pin.length !== 6 || busy || expired}
            onPress={submit}
            style={[st.key, st.keyPay, pin.length !== 6 || expired ? st.keyDisabled : null]}
          >
            <Icon name="check" size={26} color={colors.white} strokeWidth={2.4} />
          </Pressable>
        </View>

        <Pressable accessibilityRole="button" onPress={cancel} disabled={busy} style={st.cancel}>
          <Text style={st.cancelText}>Cancel payment</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function Key({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} style={({ pressed }) => [st.key, pressed ? st.keyPressed : null]}>
      <Text style={st.keyText}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.navy },
  top: { alignItems: 'center', gap: 8, paddingTop: 36, paddingHorizontal: 24, paddingBottom: 24 },
  overline: { fontSize: 13, fontWeight: '600', letterSpacing: 1.04, textTransform: 'uppercase', color: colors.onDarkSecondary },
  payee: { fontSize: 17, fontWeight: '600', color: colors.white, textAlign: 'center' },
  amount: { fontSize: 36, fontWeight: '600', letterSpacing: -0.72, color: colors.white },
  from: { fontSize: 13, color: colors.onDarkSecondary, textAlign: 'center' },
  sheet: {
    flex: 1,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    alignItems: 'center',
    gap: 18,
    paddingTop: 28,
    paddingHorizontal: 24,
    paddingBottom: 20,
  },
  title: { fontSize: 16, fontWeight: '600', color: colors.text },
  dots: { flexDirection: 'row', gap: 14 },
  dot: { width: 16, height: 16, borderRadius: 8 },
  dotOn: { backgroundColor: colors.text },
  dotOff: { borderWidth: 2, borderColor: colors.placeholder },
  expiry: { fontSize: 13, color: colors.textSecondary },
  error: { fontSize: 13, color: colors.error, textAlign: 'center' },
  pad: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginTop: 4 },
  key: { width: '32%', height: 60, borderRadius: radii.lg, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  keyPressed: { backgroundColor: colors.border },
  keyPlain: { backgroundColor: 'transparent' },
  keyPay: { backgroundColor: colors.primary },
  keyDisabled: { opacity: 0.5 },
  keyText: { fontSize: 24, fontWeight: '600', color: colors.text },
  cancel: { height: 44, paddingHorizontal: 16, justifyContent: 'center' },
  cancelText: { fontSize: 15, fontWeight: '600', color: colors.error },
});
