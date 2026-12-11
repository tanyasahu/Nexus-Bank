import React, { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError } from '../api/client';
import { api } from '../api/upi';
import { Button, Header, Input, Label, Notice, Screen } from '../components/ui';
import { attemptKey } from '../lib/idempotency';
import { formatRupees, parseAmountToPaise } from '../lib/money';
import type { RootScreenProps } from '../navigation/types';
import { useSession } from '../session';

/**
 * Request money (BR §3.5; not drawn — follows the Pay form's pattern).
 * Only NEXUS UPI IDs can be asked in the sandbox; the backend decides.
 */
export function RequestMoneyScreen({ navigation }: RootScreenProps<'RequestMoney'>) {
  const { handleAuthError } = useSession();
  const [payer, setPayer] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(attemptKey()).current;
  const lastAttempt = useRef<string | null>(null);

  const amountPaise = parseAmountToPaise(amount);
  const amountInvalid = amount.trim() !== '' && amountPaise === null;

  const submit = async () => {
    if (!payer.trim() || !amountPaise) return;
    const attempt = JSON.stringify([payer.trim().toLowerCase(), amountPaise, note.trim()]);
    if (attempt !== lastAttempt.current) {
      key.next();
      lastAttempt.current = attempt;
    }
    setBusy(true);
    setError(null);
    try {
      await api.createCollect({ payer: payer.trim(), amountPaise, note: note.trim() || undefined }, key.current());
      navigation.navigate('Tabs', { screen: 'Requests', params: { tab: 'outgoing' } });
    } catch (e) {
      if (!handleAuthError(e)) setError(e instanceof ApiError ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Request money" onBack={() => navigation.goBack()} />
      <View style={st.form}>
        <View style={st.field}>
          <Label>UPI ID or mobile number</Label>
          <Input testID="request-payer" accessibilityLabel="UPI ID or mobile number" value={payer} onChangeText={setPayer} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
        </View>
        <View style={st.field}>
          <Label>Amount</Label>
          <Input testID="request-amount" accessibilityLabel="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" invalid={amountInvalid} />
          {amountInvalid ? <Notice kind="error">Enter an amount greater than zero.</Notice> : null}
        </View>
        <View style={st.field}>
          <Label optional>Note</Label>
          <Input testID="request-note" accessibilityLabel="Note" value={note} onChangeText={setNote} maxLength={60} />
        </View>
        <View style={st.bottom}>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <Button
            title={amountPaise ? `Request ${formatRupees(amountPaise)}` : 'Request'}
            onPress={submit}
            disabled={!payer.trim() || !amountPaise}
            loading={busy}
            testID="request-submit"
          />
        </View>
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  form: { flex: 1, gap: 16, paddingTop: 4, paddingHorizontal: 16, paddingBottom: 20 },
  field: { gap: 6 },
  bottom: { marginTop: 'auto', gap: 10 },
});
