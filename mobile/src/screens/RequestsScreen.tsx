import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError } from '../api/client';
import { AccountSummary, api, CollectRequest } from '../api/upi';
import { Icon } from '../components/Icon';
import { Avatar, Button, Loading, Notice, Segmented } from '../components/ui';
import { secondsRemaining } from '../lib/countdown';
import { accountLabel, expiresIn } from '../lib/format';
import { AttemptKey, attemptKey } from '../lib/idempotency';
import { formatRupees } from '../lib/money';
import { collectStatusLabel } from '../lib/status';
import type { TabScreenProps } from '../navigation/types';
import { useLoad, useSession } from '../session';
import { colors, radii } from '../theme/tokens';

type Tab = 'incoming' | 'outgoing';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Artboard "9 · Money requests": approve (→ PIN) or decline requests to pay; cancel requests you sent. */
export function RequestsScreen({ navigation, route }: TabScreenProps<'Requests'>) {
  const { handleAuthError } = useSession();
  const [tab, setTab] = useState<Tab>(route.params?.tab ?? 'incoming');
  useEffect(() => {
    if (route.params?.tab) setTab(route.params.tab);
  }, [route.params?.tab]);

  const { data, error, reload } = useLoad(async () => {
    const [incoming, outgoing, overview, handles] = await Promise.all([api.collect('incoming'), api.collect('outgoing'), api.overview(), api.handles()]);
    return { incoming, outgoing, accounts: overview.accounts.filter((a) => a.status === 'ACTIVE'), handles, receivedAt: Date.now() };
  });
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  const [busyId, setBusyId] = useState<string | null>(null);
  const [cardError, setCardError] = useState<{ id: string; message: string } | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  // One Idempotency-Key per approval attempt (request + account), reused on retry.
  const keys = useRef(new Map<string, AttemptKey>()).current;

  const fail = (id: string, e: unknown) => {
    if (handleAuthError(e)) return;
    setCardError({ id, message: e instanceof ApiError ? e.message : String(e) });
  };

  const approve = async (r: CollectRequest, account: AccountSummary) => {
    setChoosing(null);
    setBusyId(r.id);
    setCardError(null);
    const k = `${r.id}:${account.id}`;
    if (!keys.has(k)) keys.set(k, attemptKey());
    try {
      const created = await api.approveCollect(r.id, account.id, keys.get(k)!.current());
      const context = {
        paymentId: created.paymentId,
        payeeName: created.payeeName ?? r.requesterName ?? r.requesterHandle,
        payeeHandle: r.requesterHandle,
        amountPaise: r.amountPaise,
        pinExpiresAt: created.pinExpiresAt,
        pinExpiresInSeconds: created.expiresInSeconds,
        fromAccountId: account.id,
        fromLabel: accountLabel(account),
        payerHandle: data?.handles.find((h) => h.accountId === account.id)?.handle ?? r.payerHandle,
        merchant: false,
      };
      keys.delete(k);
      if (created.status === 'AWAITING_PIN') navigation.navigate('Pin', context);
      else navigation.navigate('Result', { receipt: await api.payment(created.paymentId), context });
    } catch (e) {
      fail(r.id, e);
    } finally {
      setBusyId(null);
    }
  };

  const onPay = (r: CollectRequest) => {
    if (!data) return;
    if (data.accounts.length > 1) {
      setChoosing(choosing === r.id ? null : r.id);
      return;
    }
    const linked = data.handles.find((h) => h.handle === r.payerHandle)?.accountId;
    const account = data.accounts.find((a) => a.id === linked) ?? data.accounts[0];
    if (account) approve(r, account);
  };

  const act = async (r: CollectRequest, call: (id: string) => Promise<unknown>) => {
    setBusyId(r.id);
    setCardError(null);
    try {
      await call(r.id);
      await reload();
    } catch (e) {
      fail(r.id, e);
    } finally {
      setBusyId(null);
    }
  };

  const incoming = data?.incoming ?? [];
  const outgoing = data?.outgoing ?? [];
  const pendingIn = incoming.filter((r) => r.status === 'PENDING').length;
  const pendingOut = outgoing.filter((r) => r.status === 'PENDING').length;
  const list = tab === 'incoming' ? incoming : outgoing;
  const now = new Date();

  return (
    <SafeAreaView style={st.page} edges={['top']}>
      <ScrollView contentContainerStyle={st.scroll}>
        <View style={st.header}>
          <Text accessibilityRole="header" style={st.h1}>
            Money requests
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Request" onPress={() => navigation.navigate('RequestMoney')} style={st.requestButton}>
            <Icon name="plus" size={16} color={colors.white} strokeWidth={2.4} />
            <Text style={st.requestText}>Request</Text>
          </Pressable>
        </View>
        <Segmented
          options={[
            { value: 'incoming', label: `To pay (${pendingIn})` },
            { value: 'outgoing', label: `Sent (${pendingOut})` },
          ]}
          value={tab}
          onChange={(v) => setTab(v as Tab)}
        />

        {error ? <Notice kind="error">{error.message}</Notice> : null}
        {!data && !error ? <Loading /> : null}
        {data && list.length === 0 ? <Text style={st.empty}>{tab === 'incoming' ? 'No requests to pay.' : 'You haven’t requested money yet.'}</Text> : null}

        {list.map((r) => {
          const who = tab === 'incoming' ? r.requesterName ?? r.requesterHandle : r.payerName ?? r.payerHandle;
          const handle = tab === 'incoming' ? r.requesterHandle : r.payerHandle;
          const pending = r.status === 'PENDING';
          const warn = tab === 'incoming' && pending && (r.requesterNew || r.requesterFlagged);
          const busy = busyId === r.id;
          return (
            <View key={r.id} testID={`request-${r.id}`} style={[st.card, warn ? st.cardWarn : null]}>
              <View style={st.top}>
                <Avatar name={who} size={40} radius={12} />
                <View style={st.flex}>
                  <Text style={st.who}>{who}</Text>
                  <Text style={st.sub}>{[handle, r.note].filter(Boolean).join(' · ')}</Text>
                </View>
                <Text style={st.amount}>{formatRupees(r.amountPaise)}</Text>
              </View>

              {pending ? <Text style={st.sub}>{typeof r.expiresInSeconds === 'number' && data ? cap(expiresIn(new Date(now.getTime() + secondsRemaining(r.expiresInSeconds, data.receivedAt, now.getTime()) * 1000), now)) : ''}</Text> : <Text style={st.sub}>{collectStatusLabel(r.status)}</Text>}

              {tab === 'incoming' && pending ? (
                <>
                  {warn ? (
                    <Notice kind="warning" testID="request-warning">
                      {r.requesterFlagged
                        ? `${r.requesterHandle} has been reported for suspicious requests. To receive a refund you never need to approve a request or enter your PIN.`
                        : `You've never paid ${(r.requesterName ?? r.requesterHandle).split(' ')[0]} before. To receive a refund you never need to approve a request or enter your PIN.`}
                    </Notice>
                  ) : null}
                  <Text style={st.approveNote}>Approving will send money from your account.</Text>
                  {cardError?.id === r.id ? <Notice kind="error">{cardError.message}</Notice> : null}
                  {choosing === r.id && data ? (
                    <View style={st.choose}>
                      <Text style={st.label}>Pay from</Text>
                      {data.accounts.map((a) => (
                        <Button key={a.id} title={accountLabel(a)} kind="secondary" onPress={() => approve(r, a)} accessibilityLabel={`Pay from ${accountLabel(a)}`} />
                      ))}
                    </View>
                  ) : null}
                  <View style={st.buttons}>
                    <Button title="Decline" kind={warn ? 'danger' : 'secondary'} onPress={() => act(r, api.declineCollect)} disabled={busy} style={st.flex} />
                    <Button
                      title={`Pay ${formatRupees(r.amountPaise)}`}
                      kind={warn ? 'secondary' : 'primary'}
                      height={48}
                      onPress={() => onPay(r)}
                      loading={busy}
                      style={st.flex}
                    />
                  </View>
                </>
              ) : null}

              {tab === 'outgoing' && pending ? (
                <>
                  {cardError?.id === r.id ? <Notice kind="error">{cardError.message}</Notice> : null}
                  <Button title="Cancel request" kind="secondary" onPress={() => act(r, api.cancelCollect)} loading={busy} />
                </>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.background },
  scroll: { gap: 14, paddingTop: 20, paddingHorizontal: 16, paddingBottom: 20 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  h1: { fontSize: 22, fontWeight: '600', color: colors.text },
  requestButton: { height: 40, paddingHorizontal: 14, borderRadius: radii.md, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', gap: 6 },
  requestText: { color: colors.white, fontSize: 14, fontWeight: '600' },
  empty: { fontSize: 14, color: colors.textSecondary, textAlign: 'center', paddingVertical: 24 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl, padding: 16, gap: 12 },
  cardWarn: { borderColor: colors.pendingBorder },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  who: { fontSize: 15, fontWeight: '600', color: colors.text },
  sub: { fontSize: 13, color: colors.textSecondary },
  amount: { fontSize: 17, fontWeight: '600', color: colors.text },
  approveNote: { fontSize: 13, color: colors.textSecondary, backgroundColor: colors.background, borderRadius: radii.sm, paddingVertical: 8, paddingHorizontal: 10 },
  choose: { gap: 8 },
  label: { fontSize: 14, fontWeight: '500', color: colors.text },
  buttons: { flexDirection: 'row', gap: 10 },
});
