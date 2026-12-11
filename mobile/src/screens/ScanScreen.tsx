import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Camera, useCameraDevice, useCameraDevices, useCameraPermission } from 'react-native-vision-camera';
import { useBarcodeScannerOutput } from 'react-native-vision-camera-barcode-scanner';
import { Button, Header } from '../components/ui';
import { parseUpiQr } from '../lib/qr';
import type { RootScreenProps } from '../navigation/types';
import { colors, radii } from '../theme/tokens';

/**
 * The camera view. VisionCamera's own `CodeScanner` throws "No Camera device
 * available!" when the device list is still empty on its first render (it loads
 * a moment after the permission is granted), which crashed the app on a real
 * phone. This version waits for a device and, if none shows up, tells the
 * parent so it can offer typing the UPI ID instead.
 */
function QrCamera({
  isActive,
  onBarcodeScanned,
  onNoCamera,
}: {
  isActive: boolean;
  onBarcodeScanned: (codes: { rawValue?: string }[]) => void;
  onNoCamera: () => void;
}) {
  const back = useCameraDevice('back');
  const all = useCameraDevices();
  const device = back ?? all[0];
  const output = useBarcodeScannerOutput({ barcodeFormats: ['qr-code'], onBarcodeScanned, onError: () => undefined });

  useEffect(() => {
    if (device) return undefined;
    const timer = setTimeout(onNoCamera, 2500);
    return () => clearTimeout(timer);
  }, [device, onNoCamera]);

  if (!device) return null;
  return <Camera style={StyleSheet.absoluteFill} isActive={isActive} device={device} outputs={[output]} onError={() => undefined} />;
}

/**
 * Artboard "7 · Scan UPI QR". Reads `upi://pay?...` with VisionCamera's ML Kit
 * code scanner (Android) and hands payee, amount and note to the Pay screen.
 */
export function ScanScreen({ navigation }: RootScreenProps<'Scan'>) {
  const focused = useIsFocused();
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission();
  const [asked, setAsked] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [noCamera, setNoCamera] = useState(false);
  const markNoCamera = useCallback(() => setNoCamera(true), []);
  const done = useRef(false);

  useEffect(() => {
    if (!hasPermission && canRequestPermission && !asked) {
      setAsked(true);
      requestPermission();
    }
  }, [hasPermission, canRequestPermission, asked, requestPermission]);

  const onScanned = (codes: { rawValue?: string }[]) => {
    if (done.current) return;
    for (const c of codes) {
      if (!c.rawValue) continue;
      const qr = parseUpiQr(c.rawValue);
      if (qr) {
        done.current = true;
        navigation.replace('Pay', {
          payee: qr.handle,
          amountPaise: qr.amountPaise ?? undefined,
          note: qr.note ?? undefined,
          source: 'QR',
          fixedAmount: qr.amountPaise !== null,
        });
        return;
      }
      setInvalid(true);
    }
  };

  const denied = !hasPermission && !canRequestPermission;

  return (
    <SafeAreaView style={st.page} edges={['top', 'bottom']}>
      <Header onBack={() => navigation.goBack()} backLabel="Close scanner" backIcon="close" color={colors.white} />
      <View style={st.middle}>
        <View style={st.frame} accessibilityRole="image" accessibilityLabel="Camera view with a square to line up the QR code">
          {hasPermission ? <QrCamera isActive={focused && !done.current} onBarcodeScanned={onScanned} onNoCamera={markNoCamera} /> : null}
          <View style={[st.corner, st.tl]} />
          <View style={[st.corner, st.tr]} />
          <View style={[st.corner, st.bl]} />
          <View style={[st.corner, st.br]} />
          <View style={st.line} />
        </View>
        {denied ? (
          <Text accessibilityRole="alert" style={st.text} testID="scan-denied">
            Camera access is off for NEXUS UPI. Allow it in Settings, or type the UPI ID or mobile number instead.
          </Text>
        ) : noCamera ? (
          <Text accessibilityRole="alert" style={st.text} testID="scan-no-camera">
            We couldn’t start the camera on this phone. Type the UPI ID or mobile number instead.
          </Text>
        ) : invalid ? (
          <Text accessibilityRole="alert" style={[st.text, st.invalid]} testID="scan-invalid">
            This isn’t a valid UPI QR code.
          </Text>
        ) : (
          <Text style={st.text}>Point your camera at any UPI QR code.{'\n'}We'll fill in who you're paying.</Text>
        )}
        {denied ? <Button title="Open Settings" kind="link" onPress={() => Linking.openSettings()} /> : null}
      </View>
      <View style={st.bottom}>
        <Button title="Type UPI ID or mobile number" kind="light" onPress={() => navigation.replace('Pay')} />
        <Button title="Show my QR to receive" kind="link" onPress={() => navigation.replace('MyQr')} />
      </View>
    </SafeAreaView>
  );
}

const CORNER = 48;
const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.scanner },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 24, paddingHorizontal: 24 },
  frame: { width: 260, height: 260, borderRadius: radii.xxl, backgroundColor: '#161F38', overflow: 'hidden' },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: colors.white },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: radii.xxl },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: radii.xxl },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: radii.xxl },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: radii.xxl },
  line: { position: 'absolute', left: 20, right: 20, top: 128, height: 2, backgroundColor: colors.scanLine },
  text: { fontSize: 15, color: colors.onDarkIcon, textAlign: 'center', lineHeight: 22.5 },
  invalid: { color: '#FFB4B0' },
  bottom: { paddingTop: 16, paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
});
