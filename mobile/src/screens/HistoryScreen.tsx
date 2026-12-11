import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, Receipt } from '../api/upi';
import { Avatar, Button, Loading, Notice } from '../components/ui';
import { dayLabel, formatTime } from '../lib/format';
import { formatRupees } from '../lib/money';
import { amountView, cpName, historyStatus } from '../lib/status';
import type { TabScreenProps } from '../navigation/types';
import { useLoad } from '../session';
import { colors, radii } from '../theme/tokens';

const PAGE = 20;

/**
 * Artboard "11 · UPI history". GET /upi/payments lists the payments this
 * customer SENT and RECEIVED (newest first, each with a `direction`), so the
 * "All / Sent / Received" chips filter on `direction` here.
 */
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'sent', label: 'Sent' },
  { key: 'received', label: 'Received' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

export function HistoryScreen(_: TabScreenProps<'History'>) {
  const [pages, setPages] = useState(1);
  const [filter, setFilter] = useState<FilterKey>('all');
  const { data, error, loading, reload } = useLoad(() => api.payments(1, PAGE * pages), [pages]);
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  const all = data?.items ?? [];
  const items = all.filter((p) => (filter === 'all' ? true : filter === 'received' ? p.direction === 'RECEIVED' : p.direction !== 'RECEIVED'));
  const now = new Date();
  const groups: { day: string; items: Receipt[] }[] = [];
  for (const p of items) {
    const day = dayLabel(new Date(p.createdAt), now);
    const g = groups[groups.length - 1];
    if (g && g.day === day) g.items.push(p);
    else groups.push({ day, items: [p] });
  }

  return (
    <SafeAreaView style={st.page} edges={['top']}>
      <ScrollView contentContainerStyle={st.scroll}>
        <Text accessibilityRole="header" style={st.h1}>
          UPI history
        </Text>
        <View style={st.filters}>
          {FILTERS.map((f) => (
            <Pressable key={f.key} accessibilityRole="button" accessibilityState={{ selected: filter === f.key }} onPress={() => setFilter(f.key)} style={[st.chip, filter === f.key ? st.chipOn : null]}>
              <Text style={[st.chipText, filter === f.key ? st.chipTextOn : null]}>{f.label}</Text>
            </Pressable>
          ))}
        </View>

        {error ? <Notice kind="error">{error.message}</Notice> : null}
        {!data && loading ? <Loading /> : null}
        {data && items.length === 0 ? <Text style={st.empty}>No UPI payments yet.</Text> : null}

        {groups.map((g) => (
          <View key={g.day} style={st.section}>
            <Text accessibilityRole="header" style={st.day}>
              {g.day}
            </Text>
            {g.items.map((p, i) => {
              const s = historyStatus(p.status);
              const name = cpName(p);
              const amt = amountView(p);
              return (
                <View key={p.paymentId} testID={`history-${p.paymentId}`} style={[st.item, i < g.items.length - 1 ? st.divider : null]}>
                  <Avatar name={name} />
                  <View style={st.flex}>
                    <Text style={st.name}>{name}</Text>
                    <Text style={[st.status, { color: s.color }, p.status === 'PROCESSING' ? st.medium : null]}>
                      {formatTime(new Date(p.completedAt ?? p.createdAt))} · {s.label}
                    </Text>
                  </View>
                  <Text style={[st.amount, { color: amt.color }, amt.strike ? st.strike : null]}>{amt.text}</Text>
                </View>
              );
            })}
          </View>
        ))}

        {data && data.total > items.length ? <Button title="Show more" kind="link" onPress={() => setPages(pages + 1)} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.background },
  scroll: { gap: 14, paddingTop: 20, paddingHorizontal: 16, paddingBottom: 20 },
  h1: { fontSize: 22, fontWeight: '600', color: colors.text },
  filters: { flexDirection: 'row', gap: 8 },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.inputBorder, backgroundColor: colors.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontSize: 13, fontWeight: '500', color: colors.text },
  chipTextOn: { fontWeight: '600', color: colors.white },
  empty: { fontSize: 14, color: colors.textSecondary, textAlign: 'center', paddingVertical: 24 },
  section: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl, paddingVertical: 4, paddingHorizontal: 16 },
  day: { paddingTop: 12, paddingBottom: 4, fontSize: 13, fontWeight: '600', letterSpacing: 0.78, textTransform: 'uppercase', color: colors.textSecondary },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  name: { fontSize: 14, fontWeight: '500', color: colors.text },
  status: { fontSize: 13 },
  medium: { fontWeight: '500' },
  amount: { fontSize: 14, fontWeight: '600', color: colors.text },
  muted: { color: colors.textMuted },
  strike: { textDecorationLine: 'line-through' },
});
