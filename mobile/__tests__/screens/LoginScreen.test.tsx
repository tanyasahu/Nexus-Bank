import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { api, resetApi } from '../../test-utils/mockApi';
import { renderApp } from '../../test-utils/render';

jest.mock('../../src/api/upi', () => require('../../test-utils/mockApi'));

beforeEach(() => resetApi());

describe('LoginScreen (artboard 1)', () => {
  it('shows the design copy', () => {
    renderApp('signedOut');
    expect(screen.getByText('NEXUS BANK')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByText("Banking that's easy to read and easy to trust. Pay anyone by UPI in seconds.")).toBeTruthy();
    expect(screen.getByText('Customer ID or mobile number')).toBeTruthy();
    expect(screen.getByText('Forgot password?')).toBeTruthy();
    expect(screen.getByText('Stay safe: NEXUS BANK will never ask for your PIN, OTP or password by phone, SMS or email.')).toBeTruthy();
    expect(screen.getByText('Open an account')).toBeTruthy();
  });

  it('signs in with the cookie session and opens Home', async () => {
    renderApp('signedOut');
    fireEvent.changeText(screen.getByTestId('login-id'), '9845012214');
    fireEvent.changeText(screen.getByTestId('login-password'), 'password1');
    fireEvent.press(screen.getByTestId('login-submit'));
    expect(await screen.findByText('Aarav Kapoor')).toBeTruthy();
    expect(api.login).toHaveBeenCalledWith('9845012214', 'password1');
  });

  it('shows the backend message for wrong credentials', async () => {
    api.login.mockRejectedValueOnce(new ApiError(401, undefined, 'Invalid credentials.'));
    renderApp('signedOut');
    fireEvent.changeText(screen.getByTestId('login-id'), 'x');
    fireEvent.changeText(screen.getByTestId('login-password'), 'y');
    fireEvent.press(screen.getByTestId('login-submit'));
    expect(await screen.findByText('Invalid credentials.')).toBeTruthy();
  });

  it('sends a not-activated customer to finish onboarding (backend 403)', async () => {
    api.overview.mockRejectedValueOnce(new ApiError(403, undefined, 'Account is not activated; banking features are unavailable.'));
    renderApp('signedOut');
    fireEvent.changeText(screen.getByTestId('login-id'), 'new');
    fireEvent.changeText(screen.getByTestId('login-password'), 'pw');
    fireEvent.press(screen.getByTestId('login-submit'));
    expect(await screen.findByText('Finish opening your account')).toBeTruthy();
    fireEvent.press(screen.getByText('Sign out'));
    await waitFor(() => expect(screen.getByTestId('login-id')).toBeTruthy());
  });

  it('show/hide password toggles', () => {
    renderApp('signedOut');
    const pw = screen.getByTestId('login-password');
    expect(pw.props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByLabelText('Show password'));
    expect(screen.getByTestId('login-password').props.secureTextEntry).toBe(false);
  });
});
