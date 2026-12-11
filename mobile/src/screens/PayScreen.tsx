import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { AccountSummary, api, PinState, ResolvedPayee } from '../api/upi';
import { Icon } from '../components/Icon';
import { Avatar, Button, Header, Input, Label, Loading, Notice, Screen } from '../components/ui';
import { accountLabel, chipName, initials, limitsLine } from '../lib/format';
import { attemptKey } from '../lib/idempotency';
import { formatAmountInput, formatRupees, parseAmountToPaise } from '../lib/money';
import type { RootScreenProps } from '../navigation/types';
import { useLoad, useSession } from '../session';
import { colors, radii } from '../theme/tokens';

const looksResolvable = (q: string) => /^\d{10}$/.test(q) || /^[a-z0-9._-]{2,}@[a-z]{2,}$/i.test(q);
const RESOLVE_DELAY_MS = 600;
const PIN_HINT: Record<PinState, string | null> = { NOT_SET: 'UPI PIN not set yet', LOCKED: 'UPI PIN locked', ACTIVE: null };

/** Artboard "3 · Pay with UPI": payee → verified name → amount/note → account → PIN. */
export function PayScreen({ navigation, route }: RootScreenProps<'Pay'>) {
  const params = route.params ?? {};
  const { handleAuthError } = useSession();
  const { data, error: loadError, reload } = useLoad(async () => {
    const [overview, handles, pins, history] = await Promise.all([api.overview(), api.handles(), api.pinStatus(), api.payments(1, 20)]);
    return { overview, handles, pins, history: history.items };
  });

  // Refresh PIN status / handles when the screen regains focus (e.g. back from Set UPI PIN).
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) reload();
      focusedOnce.current = true;
    }, [reload]),
  );

  const [payee, setPayee] = useState(params.payee ?? '');
  const [resolved, setResolved] = useState<ResolvedPayee | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [amount, setAmount] = useState(params.amountPaise ? formatAmountInput(params.amountPaise) : '');
  const [note, setNote] = useState(params.note ?? '');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const fixedAmount = !!params.fixedAmount && !!params.amountPaise;
  const source = params.source ?? 'MANUAL';

  // One Idempotency-Key per attempt; reused if the same details are submitted again (retry).
  const key = useRef(attemptKey()).current;
  const lastAttempt = useRef<string | null>(null);
  const resolving = useRef<string>('');

  const accounts = useMemo(() => (data?.overview.accounts ?? []).filter((a) => a.status === 'ACTIVE'), [data]);
  useEffect(() => {
    if (!accountId && accounts.length) {
      const withPin = accounts.find((a) => data?.pins.find((p) => p.accountId === a.id)?.state === 'ACTIVE');
      setAccountId((withPin ?? accounts.find((a) => a.isPrimary) ?? accounts[0]).id);
    }
  }, [accounts, accountId, data]);

  const { data: limits } = useLoad(() => (accountId ? api.limits(accountId) : Promise.resolve(undefined)), [accountId]);

  const resolve = async (raw: string) => {
    const q = raw.trim();
    if (!looksResolvable(q) || resolving.current === q) return;
    resolving.current = q;
    try {
      const r = await api.resolve(q);
      if (resolving.current !== q) return;
      setResolved(r);
      setResolveError(null);
    } catch (e) {
      if (resolving.current !== q || handleAuthError(e)) return;
      setResolved(null);
      setResolveError(e instanceof ApiError ? e.message : String(e));
    }
  };

  // Resolve as the customer types (debounced) and straight away on blur.
  useEffect(() => {
    const q = payee.trim();
    if (!looksResolvable(q)) return;
    const t = setTimeout(() => resolve(q), RESOLVE_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payee]);

  const onPayeeChange = (v: string) => {
    setPayee(v);
    setResolved(null);
    setResolveError(null);
    resolving.current = '';
  };

  if (!data) {
    return (
      <Screen>
        <Header title="Pay with UPI" onBack={() => navigation.goBack()} />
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

  const account = accounts.find((a) => a.id === accountId) ?? null;
  const handleFor = (a: AccountSummary) => data.handles.find((h) => h.accountId === a.id)?.handle ?? data.handles[0]?.handle ?? null;
  const pinState = (a: AccountSummary): PinState => data.pins.find((p) => p.accountId === a.id)?.state ?? 'NOT_SET';
  const amountPaise = parseAmountToPaise(amount);
  const amountInvalid = amount.trim() !== '' && amountPaise === null;
  const needsPin = account ? pinState(account) !== 'ACTIVE' : false;
  const canProceed = !!resolved && !!amountPaise && !!account && !busy;

  const recentPayees = Array.from(new Map(data.history.filter((p) => p.payeeHandle).map((p) => [p.payeeHandle!, p.payeeName ?? p.payeeHandle!])).entries()).slice(0, 3);

  const proceed = async () => {
    if (!resolved || !amountPaise || !account) return;
    const attempt = JSON.stringify([resolved.handle, amountPaise, note.trim(), account.id, source]);
    if (attempt !== lastAttempt.current) {
      key.next();
      lastAttempt.current = attempt;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.createPayment(
        { fromAccountId: account.id, payee: resolved.handle, amountPaise, note: note.trim() || undefined, source },
        key.current(),
      );
      const context = {
        paymentId: created.paymentId,
        payeeName: created.payeeName ?? resolved.name,
        payeeHandle: resolved.handle,
        amountPaise,
        pinExpiresAt: created.pinExpiresAt,
        pinExpiresInSeconds: created.expiresInSeconds,
        fromAccountId: account.id,
        fromLabel: accountLabel(account),
        payerHandle: handleFor(account),
        merchant: !!resolved.merchant,
      };
      // This attempt is finished; another tap is a new payment.
      lastAttempt.current = null;
      if (created.status === 'AWAITING_PIN') navigation.navigate('Pin', context);
      else navigation.navigate('Result', { receipt: await api.payment(created.paymentId), context });
    } catch (e) {
      if (!handleAuthError(e)) setError(e instanceof ApiError ? e : new ApiError(0, undefined, String(e)));
    } finally {
      setBusy(false);
    }
  };

  const pinProblem = error && (error.code === 'UPI_PIN_NOT_SET' || error.code === 'UPI_PIN_LOCKED');

  return (
    <Screen>
      <Header
        title="Pay with UPI"
        onBack={() => navigation.goBack()}
        right={
          <Pressable accessibilityRole="button" accessibilityLabel="Scan QR instead" onPress={() => navigation.navigate('Scan')} style={st.iconButton}>
            <Icon name="scanFrame" color={colors.primary} />
          </Pressable>
        }
      />
      <View style={st.form}>
        <View style={st.field}>
          <Label>UPI ID or mobile number</Label>
          <View>
            <Input
              testID="pay-payee"
              accessibilityLabel="UPI ID or mobile number"
              value={payee}
              onChangeText={onPayeeChange}
              onBlur={() => resolve(payee)}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              verified={!!resolved}
              invalid={!!resolveError}
              style={st.payeeInput}
            />
            {resolved ? (
              <View style={st.verified} testID="payee-verified">
                <Icon name="check" size={16} color={colors.success} strokeWidth={2.4} />
                <Text style={st.verifiedText}>Verified</Text>
              </View>
            ) : null}
          </View>
          {resolved ? (
            <View style={st.payeeRow}>
              <View style={st.payeeAvatar}>
                <Text style={st.payeeInitials}>{initials(resolved.name)}</Text>
              </View>
              <Text style={st.payeeText}>
                Paying <Text style={st.bold}>{resolved.name}</Text>
                {resolved.merchant ? ' · Merchant' : ''}
              </Text>
            </View>
          ) : null}
          {resolved?.flagged ? (
            <Notice kind="warning" testID="payee-flagged">
              This UPI ID has been reported for suspicious activity. Only pay if you know this person.
            </Notice>
          ) : null}
          {resolveError ? <Notice kind="error">{resolveError}</Notice> : null}
        </View>

        <View style={st.field}>
          <Label>Amount</Label>
          <View style={[st.amountBox, amountInvalid ? st.invalid : null, fixedAmount ? st.readOnly : null]}>
            <Text style={st.rupee}>₹</Text>
            <Input
              testID="pay-amount"
              accessibilityLabel="Amount"
              value={amount}
              onChangeText={setAmount}
              editable={!fixedAmount}
              keyboardType="decimal-pad"
              style={st.amountInput}
            />
          </View>
          {amountInvalid ? <Text style={st.errorText}>Enter an amount greater than zero.</Text> : null}
          {limits ? <Text style={st.hint}>{limitsLine(limits)}</Text> : null}
        </View>

        <View style={st.field}>
          <Label optional>Note</Label>
          <Input testID="pay-note" accessibilityLabel="Note" value={note} onChangeText={setNote} maxLength={60} style={st.note} />
        </View>

        <View style={st.field}>
          <Text style={st.label}>Pay from</Text>
          {account ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Pay from ${accountLabel(account)}`} onPress={() => setPicking(!picking)} style={st.picker}>
              <AccountLine account={account} handle={handleFor(account)} hint={PIN_HINT[pinState(account)]} />
              <Icon name="chevronDown" size={18} color={colors.textSecondary} />
            </Pressable>
          ) : null}
          {picking
            ? accounts
                .filter((a) => a.id !== accountId)
                .map((a) => (
                  <Pressable
                    key={a.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Pay from ${accountLabel(a)}`}
                    onPress={() => {
                      setAccountId(a.id);
                      setPicking(false);
                    }}
                    style={st.picker}
                  >
                    <AccountLine account={a} handle={handleFor(a)} hint={PIN_HINT[pinState(a)]} />
                  </Pressable>
                ))
            : null}
          {needsPin && account ? (
            <View style={st.pinNeeded}>
              <Notice kind="warning">
                {pinState(account) === 'LOCKED'
                  ? 'Your UPI PIN is locked after 3 wrong attempts. Reset it or try after 24 hours.'
                  : 'Set a UPI PIN for this account first.'}
              </Notice>
              <Button title="Set UPI PIN" kind="secondary" onPress={() => navigation.navigate('SetPin', { accountId: account.id })} />
            </View>
          ) : null}
        </View>

        {recentPayees.length ? (
          <View style={st.field}>
            <Text style={st.label}>Recent UPI payees</Text>
            <View style={st.chips}>
              {recentPayees.map(([handle, name]) => (
                <Pressable key={handle} accessibilityRole="button" accessibilityLabel={`Pay ${name}`} onPress={() => onPayeeChange(handle)} style={st.chip}>
                  <Avatar name={name} size={28} radius={14} fontSize={12} />
                  <Text style={st.chipText}>{chipName(name)}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <View style={st.bottom}>
          {error ? (
            <View style={st.pinNeeded}>
              <Notice kind="error" testID="pay-error">
                {error.message}
              </Notice>
              {pinProblem && account ? <Button title="Set UPI PIN" kind="secondary" onPress={() => navigation.navigate('SetPin', { accountId: account.id })} /> : null}
            </View>
          ) : null}
          <Text style={st.sandbox}>Sandbox: amounts ending .11 stay pending then succeed, .12 are reversed, .13 are declined. No real money moves.</Text>
          <Button title="Proceed to enter UPI PIN" onPress={proceed} disabled={!canProceed} loading={busy} testID="pay-proceed" />
        </View>
      </View>
    </Screen>
  );
}

function AccountLine({ account, handle, hint }: { account: AccountSummary; handle: string | null; hint: string | null }) {
  return (
    <View style={st.flex}>
      <Text style={st.accountName}>{accountLabel(account)}</Text>
      <Text style={st.accountSub}>{hint ?? [handle, formatRupees(Math.trunc(account.availablePaise / 100) * 100)].filter(Boolean).join(' · ')}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: 16 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  form: { flex: 1, gap: 16, paddingTop: 4, paddingHorizontal: 16, paddingBottom: 20 },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: colors.text },
  payeeInput: { paddingRight: 100 },
  verified: { position: 'absolute', right: 12, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  verifiedText: { fontSize: 13, fontWeight: '600', color: colors.success },
  payeeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.successSoft, borderRadius: radii.md, paddingVertical: 10, paddingHorizontal: 12 },
  payeeAvatar: { width: 32, height: 32, borderRadius: radii.sm, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  payeeInitials: { fontSize: 13, fontWeight: '700', color: colors.successStrong },
  payeeText: { flex: 1, fontSize: 14, color: colors.successText },
  bold: { fontWeight: '600' },
  amountBox: {
    height: 60,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
  },
  invalid: { borderColor: colors.error, borderWidth: 1.5 },
  readOnly: { backgroundColor: colors.background },
  rupee: { fontSize: 24, fontWeight: '600', color: colors.textSecondary },
  amountInput: { flex: 1, borderWidth: 0, height: 58, paddingHorizontal: 0, fontSize: 24, fontWeight: '600', backgroundColor: 'transparent' },
  errorText: { fontSize: 13, color: colors.error },
  hint: { fontSize: 13, color: colors.textSecondary },
  note: { height: 48, fontSize: 15 },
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
  pinNeeded: { gap: 8 },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: {
    height: 40,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    backgroundColor: colors.surface,
    paddingLeft: 6,
    paddingRight: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chipText: { fontSize: 14, fontWeight: '500', color: colors.text },
  bottom: { marginTop: 'auto', gap: 10 },
  sandbox: { fontSize: 12, color: colors.textSecondary, lineHeight: 18, backgroundColor: colors.hint, borderRadius: radii.sm, paddingVertical: 8, paddingHorizontal: 10 },
});
