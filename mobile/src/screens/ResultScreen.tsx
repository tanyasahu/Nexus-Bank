import React, { useEffect, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { api, Receipt } from '../api/upi';
import { Icon } from '../components/Icon';
import { Button, Card, Row, Screen } from '../components/ui';
import { formatDateTime } from '../lib/format';
import { formatRupees } from '../lib/money';
import { pollPayment } from '../lib/polling';
import { resultKind } from '../lib/status';
import type { RootScreenProps } from '../navigation/types';
import { useSession } from '../session';
import { colors, radii } from '../theme/tokens';

/** Plain-language reasons; wording from the backend's own messages (upi-payments.service.ts, upi-rules.ts). */
const FAILURE_TEXT: Record<string, string> = {
  UPI_PIN_LOCKED: 'Your UPI PIN is locked after 3 wrong attempts.',
  UPI_REMOTE_DECLINED: 'Declined by the payee’s bank.',
  INSUFFICIENT_FUNDS: 'Not enough money in this account for this payment.',
  ACCOUNT_RESTRICTED: 'This account can’t send money.',
  UPI_HANDLE_NOT_FOUND: 'This UPI ID can’t receive money right now.',
};

function failedTitle(r: Receipt) {
  if (r.status === 'CANCELLED') return 'Payment cancelled';
  if (r.status === 'EXPIRED') return 'Payment timed out';
  return 'Payment failed';
}

function failedReason(r: Receipt) {
  if (r.status === 'EXPIRED') return 'This payment timed out. Please start again.';
  return (r.failureCode && FAILURE_TEXT[r.failureCode]) ?? null;
}

/** Artboards "5 · Payment successful" and "6 · Payment pending", plus failed and reversed in the same pattern. */
export function ResultScreen({ navigation, route }: RootScreenProps<'Result'>) {
  const { context: ctx } = route.params;
  const { handleAuthError } = useSession();
  const [receipt, setReceipt] = useState<Receipt>(route.params.receipt);
  const [balance, setBalance] = useState<number | null>(null);
  const kind = resultKind(receipt.status);

  // Pending: re-read every 3 s until final (upi-flow.md §1).
  useEffect(() => {
    if (kind !== 'pending') return;
    return pollPayment({ fetch: () => api.payment(receipt.paymentId), onUpdate: setReceipt, onDone: () => undefined });
  }, [kind, receipt.paymentId]);

  // Success: the new balance of the paying account.
  useEffect(() => {
    if (kind !== 'success') return;
    let alive = true;
    api
      .overview()
      .then((o) => {
        const a = o.accounts.find((x) => x.id === ctx.fromAccountId);
        if (alive && a) setBalance(a.balancePaise);
      })
      .catch((e) => handleAuthError(e));
    return () => {
      alive = false;
    };
  }, [kind, ctx.fromAccountId, handleAuthError]);

  const payee = (receipt.counterpartyName || receipt.payeeName) ?? ctx.payeeName;
  const payeeHandle = receipt.counterpartyHandle || receipt.payeeHandle || ctx.payeeHandle || '';
  const amount = formatRupees(receipt.amountPaise, { always: true });
  const when = new Date(receipt.completedAt ?? receipt.createdAt);
  const home = () => navigation.popToTop();
  const nexusPerson = !ctx.merchant && payeeHandle.endsWith('@nxbk');

  const share = () =>
    Share.share({
      message: `NEXUS BANK UPI receipt (sandbox)\n${amount} to ${payee} (${payeeHandle})\nUPI reference ${receipt.upiRef}\n${formatDateTime(when)}`,
    });

  return (
    <Screen style={st.page}>
      <View style={st.top}>
        <View style={[st.badge, BADGE[kind]]}>
          {kind === 'success' ? <Icon name="check" size={36} color={colors.white} strokeWidth={2.6} /> : null}
          {kind === 'pending' ? <Icon name="clock" size={34} color={colors.pending} /> : null}
          {kind === 'failed' ? <Icon name="close" size={34} color={colors.white} strokeWidth={2.6} /> : null}
          {kind === 'reversed' ? <Icon name="payArrows" size={34} color={colors.textStrong} /> : null}
        </View>
        <Text accessibilityRole="header" style={st.h1} testID="result-title">
          {kind === 'success' ? 'Payment successful' : kind === 'pending' ? 'Payment pending' : kind === 'reversed' ? 'Payment reversed' : failedTitle(receipt)}
        </Text>
        <Text style={[st.amount, kind === 'failed' || kind === 'reversed' ? st.amountMuted : null]}>{amount}</Text>
        {kind === 'success' ? (
          <Text style={st.sub}>
            sent to <Text style={st.strong}>{payee}</Text>
          </Text>
        ) : (
          <Text style={st.sub}>
            to <Text style={st.strong}>{payee}</Text>
            {payeeHandle ? ` · ${payeeHandle}` : ''}
          </Text>
        )}
      </View>

      {kind === 'success' ? (
        <>
          <Card style={st.details}>
            <Row label="To">{payeeHandle}</Row>
            <Row label="From">
              <Text style={st.rowText}>{ctx.fromLabel}</Text>
              {receipt.payerHandle ? <Text style={st.rowSub}>{receipt.payerHandle}</Text> : null}
            </Row>
            <Row label="UPI reference">
              <Text style={[st.rowText, st.strong]}>{receipt.upiRef}</Text>
            </Row>
            {receipt.note ? <Row label="Note">{receipt.note}</Row> : null}
            <Row label="Date" last>
              {formatDateTime(when)}
            </Row>
          </Card>
          {balance !== null ? (
            <View style={st.credited}>
              <Icon name="bank" size={20} color={colors.successStrong} />
              <Text style={st.creditedText}>
                {ctx.fromLabel} balance is now <Text style={st.strong}>{formatRupees(Math.trunc(balance / 100) * 100)}</Text>.
                {nexusPerson ? ` ${payee.split(' ')[0]} has been credited instantly.` : ''}
              </Text>
            </View>
          ) : null}
        </>
      ) : null}

      {kind === 'pending' ? (
        <>
          <Card style={st.pendingCard}>
            <Text style={st.body}>
              The payee's bank hasn't confirmed yet. We'll update this screen and send you a notification as soon as it does, usually within a minute.
            </Text>
            <View style={st.steps}>
              <View style={st.step}>
                <View style={st.stepDone}>
                  <Icon name="check" size={12} color={colors.white} strokeWidth={3.4} />
                </View>
                <Text style={st.stepText}>Debited from {ctx.fromLabel}</Text>
              </View>
              <View style={st.step}>
                <View style={st.stepWaiting} />
                <Text style={[st.stepText, st.secondary]}>Waiting for {payee}'s bank</Text>
              </View>
            </View>
            <View style={st.refRow}>
              <Text style={st.secondary}>UPI reference</Text>
              <Text style={st.strong}>{receipt.upiRef}</Text>
            </View>
          </Card>
          <Text style={st.footnote}>
            If the payment can't be completed, the money comes back to your account automatically and the payment shows as Reversed.
          </Text>
        </>
      ) : null}

      {kind === 'reversed' ? (
        <Card style={st.pendingCard}>
          <Text style={st.body}>
            {amount} to {payee} was reversed and is back in your account.
          </Text>
          <View style={st.refRow}>
            <Text style={st.secondary}>UPI reference</Text>
            <Text style={st.strong}>{receipt.upiRef}</Text>
          </View>
        </Card>
      ) : null}

      {kind === 'failed' ? (
        <Card style={st.pendingCard}>
          {failedReason(receipt) ? <Text style={st.body} testID="result-reason">{failedReason(receipt)}</Text> : null}
          <Text style={st.body}>No money was taken from {ctx.fromLabel}.</Text>
          {receipt.upiRef ? (
            <View style={st.refRow}>
              <Text style={st.secondary}>UPI reference</Text>
              <Text style={st.strong}>{receipt.upiRef}</Text>
            </View>
          ) : null}
        </Card>
      ) : null}

      <View style={st.bottom}>
        {kind === 'success' ? (
          <>
            <Button title="Done" onPress={home} />
            <Button title="Share receipt" kind="secondary" icon="download" onPress={share} />
          </>
        ) : (
          <>
            <Button title="Back to home" onPress={home} />
            {kind === 'failed' && receipt.failureCode === 'UPI_PIN_LOCKED' ? (
              <Button title="Reset UPI PIN" kind="secondary" onPress={() => navigation.replace('SetPin', { accountId: ctx.fromAccountId })} />
            ) : (
              <Button title="Check in UPI history" kind="link" onPress={() => navigation.navigate('Tabs', { screen: 'History' })} />
            )}
          </>
        )}
      </View>
    </Screen>
  );
}

const BADGE = {
  success: { backgroundColor: colors.success },
  pending: { backgroundColor: colors.pendingSoft, borderWidth: 2, borderColor: colors.pendingRing },
  failed: { backgroundColor: colors.error },
  reversed: { backgroundColor: colors.hint, borderWidth: 2, borderColor: colors.inputBorder },
};

const st = StyleSheet.create({
  page: { paddingTop: 48, paddingHorizontal: 16, paddingBottom: 20, gap: 20 },
  top: { alignItems: 'center', gap: 10 },
  badge: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  h1: { marginTop: 6, fontSize: 22, fontWeight: '600', color: colors.text },
  amount: { fontSize: 36, fontWeight: '600', letterSpacing: -0.72, color: colors.text },
  amountMuted: { color: colors.textMuted },
  sub: { fontSize: 15, color: colors.textSecondary, textAlign: 'center' },
  strong: { fontWeight: '600', color: colors.text },
  details: { paddingVertical: 4 },
  rowText: { fontSize: 14, color: colors.text, textAlign: 'right' },
  rowSub: { fontSize: 14, color: colors.textSecondary, textAlign: 'right' },
  credited: { backgroundColor: colors.successSoft, borderRadius: radii.lg, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', gap: 10 },
  creditedText: { flex: 1, fontSize: 14, color: colors.successText, lineHeight: 21 },
  pendingCard: { gap: 14 },
  body: { fontSize: 15, lineHeight: 22.5, color: colors.text },
  steps: { gap: 12 },
  step: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  stepDone: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
  stepWaiting: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.pendingRing },
  stepText: { fontSize: 14, color: colors.text },
  secondary: { color: colors.textSecondary, fontSize: 14 },
  refRow: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 12 },
  footnote: { fontSize: 14, color: colors.textSecondary, lineHeight: 21, textAlign: 'center' },
  bottom: { marginTop: 'auto', gap: 10 },
});
