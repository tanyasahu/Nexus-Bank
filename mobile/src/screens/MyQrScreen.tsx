import Clipboard from '@react-native-clipboard/clipboard';
import React, { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { api } from '../api/upi';
import { Button, Card, Header, Input, Label, Loading, Notice, Screen, Segmented } from '../components/ui';
import { accountLabel, initials } from '../lib/format';
import { formatRupees, parseAmountToPaise } from '../lib/money';
import { buildUpiQr } from '../lib/qr';
import type { RootScreenProps } from '../navigation/types';
import { useLoad } from '../session';
import { colors, radii } from '../theme/tokens';

/** Artboard "8 · My QR": the customer's own UPI QR for a chosen handle, optionally with an amount. */
export function MyQrScreen({ navigation }: RootScreenProps<'MyQr'>) {
  const { data, error } = useLoad(async () => {
    const [overview, handles] = await Promise.all([api.overview(), api.handles()]);
    return { overview, handles };
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [withAmount, setWithAmount] = useState(false);
  const [amount, setAmount] = useState('');
  const [copied, setCopied] = useState(false);

  if (!data) {
    return (
      <Screen>
        <Header title="My QR" onBack={() => navigation.goBack()} />
        {error ? (
          <View style={st.pad}>
            <Notice kind="error">{error.message}</Notice>
          </View>
        ) : (
          <Loading />
        )}
      </Screen>
    );
  }

  const name = `${data.overview.customer.firstName} ${data.overview.customer.lastName}`;
  const handle = data.handles.find((h) => h.handle === selected) ?? data.handles[0];
  const account = handle ? data.overview.accounts.find((a) => a.id === handle.accountId) : undefined;
  const amountPaise = withAmount ? parseAmountToPaise(amount) : null;
  const qr = handle ? buildUpiQr({ handle: handle.handle, name, amountPaise }) : null;

  return (
    <Screen>
      <Header title="My QR" onBack={() => navigation.goBack()} />
      <View style={st.body}>
        {data.handles.length > 1 ? (
          <Segmented role="button" options={data.handles.map((h) => ({ value: h.handle, label: h.handle }))} value={handle.handle} onChange={setSelected} />
        ) : null}

        {handle && qr ? (
          <Card style={st.card}>
            <View style={st.me}>
              <Text style={st.meText}>{initials(name)}</Text>
            </View>
            <View style={st.center}>
              <Text style={st.name}>{name}</Text>
              <Text style={st.sub}>{[handle.handle, account ? accountLabel(account) : handle.accountLabel].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={st.qr} accessible accessibilityRole="image" accessibilityLabel={`QR code for ${handle.handle}`}>
              <QRCode value={qr} size={196} color={colors.navy} backgroundColor={colors.white} ecl="H" />
              <View style={st.logo}>
                <Text style={st.logoText}>N</Text>
              </View>
            </View>
            {amountPaise ? <Text style={st.amount}>{formatRupees(amountPaise, { always: true })}</Text> : null}
            <Text style={st.hint}>Any UPI app can scan this to pay you.</Text>
          </Card>
        ) : null}

        {withAmount ? (
          <View style={st.field}>
            <Label>Amount</Label>
            <Input testID="myqr-amount" accessibilityLabel="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" invalid={amount.trim() !== '' && amountPaise === null} />
          </View>
        ) : (
          <Button title="Add an amount" kind="dashed" icon="plus" onPress={() => setWithAmount(true)} />
        )}

        <View style={st.actions}>
          <Button title="Share QR" onPress={() => qr && Share.share({ message: qr })} style={st.flex} />
          <Button
            title={copied ? 'Copied' : 'Copy UPI ID'}
            kind="secondary"
            height={52}
            onPress={() => {
              Clipboard.setString(handle.handle);
              setCopied(true);
            }}
            style={st.flex}
          />
        </View>
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: 16 },
  body: { flex: 1, gap: 16, paddingTop: 4, paddingHorizontal: 16, paddingBottom: 20 },
  card: { borderRadius: radii.xxl, padding: 24, alignItems: 'center', gap: 14 },
  me: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  meText: { color: colors.white, fontSize: 17, fontWeight: '600' },
  center: { alignItems: 'center' },
  name: { fontSize: 18, fontWeight: '600', color: colors.text },
  sub: { fontSize: 14, color: colors.textSecondary, textAlign: 'center' },
  qr: { width: 220, height: 220, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  logo: {
    position: 'absolute',
    width: 48,
    height: 48,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 6,
    borderColor: colors.white,
  },
  logoText: { color: colors.white, fontSize: 18, fontWeight: '700' },
  amount: { fontSize: 22, fontWeight: '600', color: colors.text },
  hint: { fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
  field: { gap: 6 },
  actions: { marginTop: 'auto', flexDirection: 'row', gap: 10 },
});
