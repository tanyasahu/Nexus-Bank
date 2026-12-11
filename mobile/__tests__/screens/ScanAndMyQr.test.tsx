import Clipboard from '@react-native-clipboard/clipboard';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { parseUpiQr } from '../../src/lib/qr';
import { resetApi } from '../../test-utils/mockApi';
import { currentRoute, renderScreen } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

const cam = (globalThis as any).__camera;
beforeEach(() => {
  resetApi();
  cam.status = 'authorized';
  cam.granted = true;
  cam.onScan = null;
  cam.device = { id: 'back-camera' };
});

describe('ScanScreen (artboard 7)', () => {
  it('shows the camera and the design copy', async () => {
    await renderScreen('Scan');
    expect(screen.getByTestId('camera')).toBeTruthy();
    expect(screen.getByText("Point your camera at any UPI QR code.\nWe'll fill in who you're paying.")).toBeTruthy();
    expect(screen.getByText('Type UPI ID or mobile number')).toBeTruthy();
    expect(screen.getByText('Show my QR to receive')).toBeTruthy();
    expect(screen.getByLabelText('Close scanner')).toBeTruthy();
  });

  it('a UPI QR with an amount opens Pay with a fixed amount', async () => {
    await renderScreen('Scan');
    await act(async () => cam.onScan('upi://pay?pa=chaico@nxbk&pn=Chai%20Co.&am=340.11&cu=INR&tn=Tea'));
    await waitFor(() => expect(currentRoute()?.name).toBe('Pay'));
    expect(currentRoute()?.params).toEqual({ payee: 'chaico@nxbk', amountPaise: 34011, note: 'Tea', source: 'QR', fixedAmount: true });
  });

  it('a QR without an amount leaves it editable', async () => {
    await renderScreen('Scan');
    await act(async () => cam.onScan('upi://pay?pa=meera.iyer@nxbk&pn=Meera'));
    await waitFor(() => expect(currentRoute()?.params).toMatchObject({ payee: 'meera.iyer@nxbk', fixedAmount: false }));
  });

  it('says so when the QR is not a UPI QR', async () => {
    await renderScreen('Scan');
    await act(async () => cam.onScan('https://example.com'));
    expect(screen.getByTestId('scan-invalid')).toHaveTextContent('This isn’t a valid UPI QR code.');
    expect(currentRoute()?.name).toBe('Scan');
  });

  it('no camera device reported (real phone, device list still empty): no crash, offers typing instead', async () => {
    jest.useFakeTimers();
    try {
      cam.device = null;
      await renderScreen('Scan');
      expect(screen.queryByTestId('camera')).toBeNull();
      expect(screen.queryByTestId('scan-no-camera')).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(2600);
      });
      expect(screen.getByTestId('scan-no-camera')).toBeTruthy();
      expect(currentRoute()?.name).toBe('Scan');
      fireEvent.press(screen.getByText('Type UPI ID or mobile number'));
      expect(currentRoute()?.name).toBe('Pay');
    } finally {
      jest.useRealTimers();
    }
  });

  it('camera permission denied: offers typing the UPI ID instead', async () => {
    cam.status = 'denied';
    await renderScreen('Scan');
    expect(screen.queryByTestId('camera')).toBeNull();
    expect(screen.getByTestId('scan-denied')).toBeTruthy();
    fireEvent.press(screen.getByText('Type UPI ID or mobile number'));
    expect(currentRoute()?.name).toBe('Pay');
  });
});

describe('MyQrScreen (artboard 8)', () => {
  const qrValue = () => screen.getByTestId('qr-code').props.accessibilityHint as string;

  it('shows my QR for the primary handle', async () => {
    await renderScreen('MyQr');
    expect(await screen.findByText('Aarav Kapoor')).toBeTruthy();
    expect(screen.getByText('aarav.kapoor@nxbk · Savings •• 4821')).toBeTruthy();
    expect(screen.getByText('Any UPI app can scan this to pay you.')).toBeTruthy();
    expect(parseUpiQr(qrValue())).toEqual({ handle: 'aarav.kapoor@nxbk', name: 'Aarav Kapoor', amountPaise: null, note: null });
  });

  it('switches handle and adds an amount', async () => {
    await renderScreen('MyQr');
    fireEvent.press(await screen.findByText('9845012214@nxbk'));
    expect(parseUpiQr(qrValue())?.handle).toBe('9845012214@nxbk');
    fireEvent.press(screen.getByText('Add an amount'));
    fireEvent.changeText(screen.getByTestId('myqr-amount'), '600');
    expect(parseUpiQr(qrValue())?.amountPaise).toBe(60000);
    expect(screen.getByText('₹600.00')).toBeTruthy();
  });

  it('copies the UPI ID', async () => {
    await renderScreen('MyQr');
    fireEvent.press(await screen.findByText('Copy UPI ID'));
    expect(Clipboard.setString).toHaveBeenCalledWith('aarav.kapoor@nxbk');
  });
});
