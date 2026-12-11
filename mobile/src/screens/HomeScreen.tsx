import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../api/upi';
import { Icon, IconName } from '../components/Icon';
import { Avatar, Loading, Notice } from '../components/ui';
import { accountLabel, dayLabel, expiresIn, formatTime, initials } from '../lib/format';
import { formatRupees, splitRupees } from '../lib/money';
import { amountView, cpHandle, cpName, historyStatus } from '../lib/status';
import type { TabScreenProps } from '../navigation/types';
import { useLoad, useSession } from '../session';
import { balanceGradient, colors, radii } from '../theme/tokens';

const greeting = (d: Date) => (d.getHours() < 12 ? 'Good morning' : d.getHours() < 17 ? 'Good afternoon' : 'Good evening');

/** Artboard "2 · Home": balances, UPI actions, a pending request, recent UPI. */
export function HomeScreen({ navigation }: TabScreenProps<'Home'>) {
  const { signOut } = useSession();
  const [hidden, setHidden] = useState(false);
  const { data, error, loading, reload } = useLoad(async () => {
    const [overview, payments, incoming] = await Promise.all([api.overview(), api.payments(1, 3), api.collect('incoming')]);
    return { overview, payments: payments.items, request: incoming.find((r) => r.status === 'PENDING') ?? null };
  });
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  if (!data) {
    return (
      <SafeAreaView style={st.flex} edges={['top']}>
        {error ? (
          <View style={st.pad}>
            <Notice kind="error">{error.message}</Notice>
          </View>
        ) : loading ? (
          <Loading />
        ) : null}
      </SafeAreaView>
    );
  }

  const { overview, payments, request } = data;
  const name = `${overview.customer.firstName} ${overview.customer.lastName}`;
  const total = splitRupees(overview.totals.totalBalancePaise);
  const accounts = overview.accounts.filter((a) => a.status === 'ACTIVE').slice(0, 2);
  const now = new Date();

  const confirmSignOut = () =>
    Alert.alert('Sign out', 'Sign out of NEXUS UPI?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);

  return (
    <SafeAreaView style={st.flex} edges={['top']}>
      <View style={st.page}>
        <View style={st.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Sign out" onPress={confirmSignOut} style={st.who}>
            <View style={st.me}>
              <Text style={st.meText}>{initials(name)}</Text>
            </View>
            <View>
              <Text style={st.greet}>{greeting(now)}</Text>
              <Text style={st.name}>{name}</Text>
            </View>
          </Pressable>
          <View accessible accessibilityLabel={`Notifications, ${overview.unreadAlerts} unread`} style={st.bell}>
            <Icon name="bell" size={20} color={colors.textStrong} strokeWidth={1.8} />
            {overview.unreadAlerts > 0 ? <View style={st.dot} /> : null}
          </View>
        </View>

        <LinearGradient colors={[...balanceGradient.colors]} locations={[...balanceGradient.locations]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.balance}>
          <View style={st.balanceTop}>
            <Text style={st.overline}>Total balance</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={hidden ? 'Show balance' : 'Hide balance'} onPress={() => setHidden(!hidden)} style={st.hide}>
              <Icon name="eye" size={16} color={colors.onDarkIcon} />
            </Pressable>
          </View>
          <Text testID="total-balance" style={st.total}>
            {hidden ? '₹ ••••••' : total.whole}
            {hidden ? null : <Text style={st.totalPaise}>{total.paise}</Text>}
          </Text>
          <View style={st.tiles}>
            {accounts.map((a) => (
              <View key={a.id} style={st.tile}>
                <Text style={st.tileLabel}>{accountLabel(a)}</Text>
                <Text style={st.tileAmount}>{hidden ? '₹ ••••' : formatRupees(Math.trunc(a.balancePaise / 100) * 100)}</Text>
              </View>
            ))}
          </View>
        </LinearGradient>

        <View style={st.upi} accessibilityLabel="UPI">
          <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Pay')} style={st.payButton}>
            <Icon name="arrowRight" size={20} color={colors.white} />
            <Text style={st.payText}>Pay via UPI</Text>
          </Pressable>
          <View style={st.actions}>
            <Action icon="scanQr" label="Scan QR" onPress={() => navigation.navigate('Scan')} />
            <Action icon="arrowLeft" label="Request" onPress={() => navigation.navigate('RequestMoney')} />
            <Action icon="myQr" label="My QR" onPress={() => navigation.navigate('MyQr')} />
          </View>
        </View>

        {request ? (
          <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Requests', { tab: 'incoming' })} style={st.request}>
            <View style={st.requestAvatar}>
              <Text style={st.requestInitials}>{initials(request.requesterName ?? request.requesterHandle)}</Text>
            </View>
            <View style={st.flex}>
              <Text style={st.requestTitle}>
                {request.requesterName ?? request.requesterHandle} requested {formatRupees(request.amountPaise)}
              </Text>
              <Text style={st.requestSub}>{[request.note, expiresIn(new Date(request.expiresAt), now)].filter(Boolean).join(' · ')}</Text>
            </View>
            <Icon name="chevronRight" size={18} color={colors.pendingText} />
          </Pressable>
        ) : null}

        <View style={st.recent}>
          <View style={st.recentHead}>
            <Text style={st.h2}>Recent UPI</Text>
            <Text accessibilityRole="link" style={st.seeAll} onPress={() => navigation.navigate('History')}>
              See all
            </Text>
          </View>
          {payments.length === 0 ? <Text style={st.empty}>No UPI payments yet.</Text> : null}
          {payments.map((p, i) => {
            const status = historyStatus(p.status);
            const when = new Date(p.completedAt ?? p.createdAt);
            const day = dayLabel(when, now);
            return (
              <View key={p.paymentId} style={[st.item, i < payments.length - 1 ? st.itemDivider : null]}>
                <Avatar name={cpName(p) || '?'} />
                <View style={st.flex}>
                  <Text style={st.itemName}>{cpName(p)}</Text>
                  <Text style={st.itemSub}>
                    {day === 'Today' ? `Today, ${formatTime(when)}` : day} · {cpHandle(p)}
                  </Text>
                </View>
                <Text style={[st.itemAmount, { color: amountView(p).color }, amountView(p).strike ? st.strike : null]}>{amountView(p).text}</Text>
              </View>
            );
          })}
        </View>
      </View>
    </SafeAreaView>
  );
}

function Action({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={st.action}>
      <View style={st.actionIcon}>
        <Icon name={icon} color={colors.primary} />
      </View>
      <Text style={st.actionText}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  flex: { flex: 1, backgroundColor: 'transparent' },
  pad: { padding: 16 },
  page: { flex: 1, gap: 16, paddingTop: 20, paddingHorizontal: 16, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  who: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  me: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  meText: { color: colors.white, fontSize: 14, fontWeight: '600' },
  greet: { fontSize: 14, color: colors.textSecondary },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  bell: { width: 44, height: 44, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 9, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.notificationDot, borderWidth: 2, borderColor: colors.white },
  balance: { borderRadius: radii.xxl, paddingVertical: 18, paddingHorizontal: 20, gap: 8, backgroundColor: colors.navyMid },
  balanceTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  overline: { fontSize: 13, fontWeight: '600', letterSpacing: 1.04, textTransform: 'uppercase', color: colors.onDarkSecondary },
  hide: { width: 36, height: 36, borderRadius: radii.md, backgroundColor: colors.navyTile, alignItems: 'center', justifyContent: 'center' },
  total: { fontSize: 30, fontWeight: '600', letterSpacing: -0.6, color: colors.white },
  totalPaise: { fontSize: 19, color: colors.onDarkSecondary },
  tiles: { flexDirection: 'row', gap: 8, marginTop: 4 },
  tile: { flex: 1, backgroundColor: colors.navyTile, borderRadius: radii.lg, paddingVertical: 10, paddingHorizontal: 12 },
  tileLabel: { fontSize: 13, color: colors.onDarkSecondary },
  tileAmount: { fontSize: 15, fontWeight: '600', color: colors.white },
  upi: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl, padding: 16, gap: 14 },
  payButton: { height: 52, borderRadius: radii.lg, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  payText: { color: colors.white, fontSize: 16, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, alignItems: 'center', gap: 6 },
  actionIcon: { width: 52, height: 52, borderRadius: radii.xl, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 14, fontWeight: '500', color: colors.text },
  request: {
    backgroundColor: colors.pendingSoft,
    borderWidth: 1,
    borderColor: colors.pendingBorder,
    borderRadius: radii.xl,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  requestAvatar: { width: 36, height: 36, borderRadius: radii.md, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  requestInitials: { color: colors.pending, fontSize: 14, fontWeight: '700' },
  requestTitle: { fontSize: 14, fontWeight: '600', color: colors.text },
  requestSub: { fontSize: 13, color: colors.pendingText },
  recent: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl, paddingVertical: 4, paddingHorizontal: 16 },
  recentHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12, paddingBottom: 4 },
  h2: { fontSize: 16, fontWeight: '600', color: colors.text },
  seeAll: { fontSize: 13, fontWeight: '600', color: colors.primary },
  empty: { fontSize: 13, color: colors.textSecondary, paddingVertical: 10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  itemDivider: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  itemName: { fontSize: 14, fontWeight: '500', color: colors.text },
  itemSub: { fontSize: 13, color: colors.textSecondary },
  itemAmount: { fontSize: 14, fontWeight: '600', color: colors.text },
  strike: { textDecorationLine: 'line-through' },
});
