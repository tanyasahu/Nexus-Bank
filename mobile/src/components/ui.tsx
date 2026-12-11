/**
 * Shared building blocks, styled from the NEXUS UPI artboards (tokens.ts).
 */
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { avatarTone, initials } from '../lib/format';
import { colors, controls, radii } from '../theme/tokens';
import { Icon, IconName } from './Icon';

export function Screen({
  children,
  scroll = true,
  dark,
  style,
  edges = ['top', 'bottom'],
}: {
  children: React.ReactNode;
  scroll?: boolean;
  dark?: string;
  style?: StyleProp<ViewStyle>;
  edges?: ('top' | 'bottom')[];
}) {
  const bg = dark ?? colors.background;
  return (
    <SafeAreaView style={[s.flex, { backgroundColor: bg }]} edges={edges}>
      {scroll ? (
        <ScrollView contentContainerStyle={[s.scroll, style]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[s.flex, style]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Header({
  title,
  onBack,
  backLabel = 'Back',
  backIcon = 'back',
  right,
  color = colors.text,
}: {
  title?: string;
  onBack?: () => void;
  backLabel?: string;
  backIcon?: IconName;
  right?: React.ReactNode;
  color?: string;
}) {
  return (
    <View style={s.header}>
      {onBack ? (
        <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack} style={s.iconButton} hitSlop={4}>
          <Icon name={backIcon} color={color} />
        </Pressable>
      ) : null}
      {title ? (
        <Text accessibilityRole="header" style={[s.headerTitle, { color }]}>
          {title}
        </Text>
      ) : null}
      {right ? <View style={s.headerRight}>{right}</View> : null}
    </View>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'danger' | 'link' | 'dashed' | 'light';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  loading,
  icon,
  style,
  height,
  testID,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  loading?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  height?: number;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const k = BUTTON[kind];
  const off = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [s.button, k.box, height ? { height } : null, off ? s.disabled : null, pressed ? s.pressed : null, style]}
    >
      {loading ? (
        <ActivityIndicator color={k.text.color as string} />
      ) : (
        <>
          {icon ? <Icon name={icon} size={18} color={k.text.color as string} /> : null}
          <Text style={[s.buttonText, k.text]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

const BUTTON: Record<ButtonKind, { box: ViewStyle; text: TextStyle }> = {
  primary: { box: { backgroundColor: colors.primary }, text: { color: colors.white, fontSize: 16 } },
  secondary: { box: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.inputBorder, height: 48 }, text: { color: colors.text, fontSize: 15 } },
  danger: { box: { backgroundColor: colors.error, height: 48 }, text: { color: colors.white, fontSize: 15 } },
  link: { box: { backgroundColor: 'transparent', height: 44 }, text: { color: colors.primary, fontSize: 15 } },
  dashed: { box: { backgroundColor: 'transparent', borderWidth: 1, borderStyle: 'dashed', borderColor: colors.placeholder, height: 48 }, text: { color: colors.primary, fontSize: 15 } },
  light: { box: { backgroundColor: colors.white }, text: { color: colors.text, fontSize: 16 } },
};

export function Label({ children, optional }: { children: string; optional?: boolean }) {
  return (
    <Text style={s.label}>
      {children}
      {optional ? <Text style={s.optional}> (optional)</Text> : null}
    </Text>
  );
}

export const Input = React.forwardRef<TextInput, TextInputProps & { invalid?: boolean; verified?: boolean }>(function Input(
  { style, invalid, verified, ...rest },
  ref,
) {
  return (
    <TextInput
      ref={ref}
      placeholderTextColor={colors.placeholder}
      style={[s.input, verified ? s.inputVerified : null, invalid ? s.inputInvalid : null, rest.editable === false ? s.inputReadOnly : null, style]}
      {...rest}
    />
  );
});

export function Card({ children, style, testID }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  return (
    <View testID={testID} style={[s.card, style]}>
      {children}
    </View>
  );
}

export function Avatar({ name, size = 36, radius = 10, fontSize = 14 }: { name: string; size?: number; radius?: number; fontSize?: number }) {
  const t = avatarTone(name);
  return (
    <View style={[s.avatar, { width: size, height: size, borderRadius: radius, backgroundColor: t.bg }]} accessibilityElementsHidden importantForAccessibility="no">
      <Text style={{ color: t.fg, fontSize, fontWeight: '700' }}>{initials(name)}</Text>
    </View>
  );
}

/** Inline message: error (red), warning (amber), info (grey), success (green). */
export function Notice({ kind, children, testID }: { kind: 'error' | 'warning' | 'info' | 'success'; children: React.ReactNode; testID?: string }) {
  const k = NOTICE[kind];
  return (
    <View testID={testID} accessibilityRole={kind === 'error' ? 'alert' : undefined} style={[s.notice, { backgroundColor: k.bg }]}>
      {k.icon ? <Icon name={k.icon} size={18} color={k.iconColor} /> : null}
      <Text style={[s.noticeText, { color: k.fg }]}>{children}</Text>
    </View>
  );
}

const NOTICE = {
  error: { bg: colors.errorSoft, fg: colors.error, icon: 'warning' as IconName, iconColor: colors.error },
  warning: { bg: colors.pendingSoft, fg: colors.pendingText, icon: 'warning' as IconName, iconColor: colors.pending },
  info: { bg: colors.background, fg: colors.textSecondary, icon: undefined, iconColor: '' },
  success: { bg: colors.successSoft, fg: colors.successText, icon: 'check' as IconName, iconColor: colors.successStrong },
};

/** Two-way switch (My QR handles, Requests tabs). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  role = 'tab',
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  role?: 'tab' | 'button';
}) {
  return (
    <View style={s.segmented} accessibilityRole={role === 'tab' ? 'tablist' : undefined}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole={role}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={[s.segment, on ? s.segmentOn : null]}
          >
            <Text numberOfLines={1} style={[s.segmentText, on ? s.segmentTextOn : null]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Loading() {
  return (
    <View style={s.loading}>
      <ActivityIndicator color={colors.primary} accessibilityLabel="Loading" />
    </View>
  );
}

/** Label + value row on receipts. */
export function Row({ label, children, last }: { label: string; children: React.ReactNode; last?: boolean }) {
  return (
    <View style={[s.row, last ? null : s.rowDivider]}>
      <Text style={s.rowLabel}>{label}</Text>
      <View style={s.rowValue}>{typeof children === 'string' ? <Text style={s.rowText}>{children}</Text> : children}</View>
    </View>
  );
}

export const s = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 16, paddingHorizontal: 12, paddingBottom: 8 },
  headerTitle: { fontSize: 18, fontWeight: '600' },
  headerRight: { marginLeft: 'auto' },
  iconButton: { width: controls.touch, height: controls.touch, alignItems: 'center', justifyContent: 'center' },
  button: {
    height: controls.buttonHeight,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  buttonText: { fontWeight: '600' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
  label: { fontSize: 14, fontWeight: '500', color: colors.text },
  optional: { fontWeight: '400', color: colors.textSecondary },
  input: {
    height: controls.inputHeight,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  inputVerified: { borderWidth: 1.5, borderColor: colors.success },
  inputInvalid: { borderWidth: 1.5, borderColor: colors.error },
  inputReadOnly: { backgroundColor: colors.background },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radii.xl, padding: 16 },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  notice: { flexDirection: 'row', gap: 10, borderRadius: radii.sm, padding: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 19.5 },
  segmented: { flexDirection: 'row', backgroundColor: colors.border, borderRadius: radii.lg, padding: 4, gap: 4 },
  segment: { flex: 1, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  segmentOn: { backgroundColor: colors.surface },
  segmentText: { fontSize: 14, fontWeight: '500', color: colors.textSecondary },
  segmentTextOn: { fontWeight: '600', color: colors.text },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 12 },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: colors.divider },
  rowLabel: { fontSize: 14, color: colors.textSecondary },
  rowValue: { flexShrink: 1, alignItems: 'flex-end' },
  rowText: { fontSize: 14, color: colors.text, textAlign: 'right' },
});
