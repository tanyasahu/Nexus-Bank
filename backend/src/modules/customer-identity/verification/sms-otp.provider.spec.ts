import { HttpException, Logger } from '@nestjs/common';
import { SandboxSmsOtpProvider, TwilioVerifyProvider } from './sms-otp.provider';

/**
 * Module 07 TD §5 / ADR-0041: Twilio Verify mapping, the daily cap, the
 * cooldown, error codes, and that the auth token and the code are never logged.
 */
const SECRET = 'tw-auth-token-SECRET-123';
const CODE = '482913';

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;

function errOf(p: Promise<unknown>) {
  return p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => {
      if (!(e instanceof HttpException)) throw e;
      const body = e.getResponse() as { code?: string; message?: string };
      return { status: e.getStatus(), code: body.code, message: typeof body === 'string' ? body : body.message };
    },
  );
}

describe('TwilioVerifyProvider', () => {
  const env = { ...process.env };
  let fetchMock: jest.Mock;
  let logs: string[];

  beforeEach(() => {
    process.env.TWILIO_ACCOUNT_SID = 'ACtest';
    process.env.TWILIO_AUTH_TOKEN = SECRET;
    process.env.TWILIO_VERIFY_SERVICE_SID = 'VAtest';
    process.env.TWILIO_VERIFY_BASE_URL = 'https://verify.example.test';
    process.env.TWILIO_DAILY_SEND_CAP = '3';
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
    logs = [];
    const capture = (...a: unknown[]) => {
      logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    };
    for (const m of ['log', 'warn', 'error', 'debug', 'verbose'] as const) jest.spyOn(Logger.prototype, m).mockImplementation(capture as never);
    for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const) jest.spyOn(console, m).mockImplementation(capture);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(new Date('2026-11-27T10:00:00'));
  });

  afterEach(() => {
    process.env = { ...env };
    jest.useRealTimers();
    jest.restoreAllMocks();
    expect(logs.join('\n')).not.toContain(SECRET);
    expect(logs.join('\n')).not.toContain(CODE);
  });

  it('sends a verification as a form POST with Basic auth and returns no devOtp', async () => {
    fetchMock.mockResolvedValue(json(201, { status: 'pending' }));
    const p = new TwilioVerifyProvider();
    const out = await p.send('c1', '+919876543210');
    expect(out).toEqual({ state: 'PENDING', expiresInSeconds: 600 });
    expect(out).not.toHaveProperty('devOtp');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://verify.example.test/v2/Services/VAtest/Verifications');
    expect(init.method).toBe('POST');
    expect(init.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(init.headers.authorization).toBe(`Basic ${Buffer.from(`ACtest:${SECRET}`).toString('base64')}`);
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ To: '+919876543210', Channel: 'sms' });
  });

  it('enforces the 30 s per-customer cooldown with today’s message', async () => {
    fetchMock.mockResolvedValue(json(201, { status: 'pending' }));
    const p = new TwilioVerifyProvider();
    await p.send('c1', '+919876543210');
    expect(await errOf(p.send('c1', '+919876543210'))).toMatchObject({ status: 400, message: 'Please wait before requesting another OTP.' });
    await p.send('c2', '+919876543211'); // other customers are not blocked
    jest.setSystemTime(new Date('2026-11-27T10:00:31'));
    await p.send('c1', '+919876543210');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('stops at the daily cap with 429 OTP_DAILY_CAP_REACHED, counts only successful sends, and resets at local midnight', async () => {
    const p = new TwilioVerifyProvider();
    fetchMock.mockResolvedValueOnce(json(503, {}));
    await errOf(p.send('c0', '+910000000000'));
    fetchMock.mockResolvedValue(json(201, { status: 'pending' }));
    for (const c of ['c1', 'c2', 'c3']) await p.send(c, '+919876543210');
    expect(await errOf(p.send('c4', '+919876543210'))).toEqual({
      status: 429,
      code: 'OTP_DAILY_CAP_REACHED',
      message: "Today's SMS allowance for this demo is used up. Try again tomorrow.",
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    jest.setSystemTime(new Date('2026-11-28T00:00:01'));
    await p.send('c4', '+919876543210');
  });

  it.each([
    [json(400, { code: 21608, message: 'unverified' }), 400, 'MOBILE_NOT_ALLOWED_ON_TRIAL'],
    [json(429, { code: 60203, message: 'max attempts' }), 429, 'OTP_RATE_LIMITED'],
    [json(400, { code: 60203 }), 429, 'OTP_RATE_LIMITED'],
    [json(429, {}), 429, 'OTP_RATE_LIMITED'],
    [json(401, { code: 20003 }), 503, 'SMS_PROVIDER_UNAVAILABLE'],
    [json(500, {}), 503, 'SMS_PROVIDER_UNAVAILABLE'],
  ])('maps a failed send to a stable code (%#)', async (res, status, code) => {
    fetchMock.mockResolvedValue(res);
    const p = new TwilioVerifyProvider();
    expect(await errOf(p.send('c1', '+919876543210'))).toMatchObject({ status, code });
    // A failed send does not start the cooldown.
    fetchMock.mockResolvedValue(json(201, { status: 'pending' }));
    await p.send('c1', '+919876543210');
  });

  it('maps a network error to 503 SMS_PROVIDER_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect(await errOf(new TwilioVerifyProvider().send('c1', '+919876543210'))).toMatchObject({ status: 503, code: 'SMS_PROVIDER_UNAVAILABLE' });
  });

  it('checks a code: approved, pending → wrong, 404 → expired', async () => {
    const p = new TwilioVerifyProvider();
    fetchMock.mockResolvedValueOnce(json(200, { status: 'approved' }));
    expect(await p.check('c1', '+919876543210', CODE)).toBe('approved');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://verify.example.test/v2/Services/VAtest/VerificationCheck');
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ To: '+919876543210', Code: CODE });
    fetchMock.mockResolvedValueOnce(json(200, { status: 'pending' }));
    expect(await p.check('c1', '+919876543210', CODE)).toBe('wrong');
    fetchMock.mockResolvedValueOnce(json(404, { code: 20404 }));
    expect(await p.check('c1', '+919876543210', CODE)).toBe('expired');
  });

  it('maps any other check failure to 503 SMS_PROVIDER_UNAVAILABLE', async () => {
    const p = new TwilioVerifyProvider();
    fetchMock.mockResolvedValueOnce(json(500, {}));
    expect(await errOf(p.check('c1', '+919876543210', CODE))).toMatchObject({ status: 503, code: 'SMS_PROVIDER_UNAVAILABLE' });
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await errOf(p.check('c1', '+919876543210', CODE))).toMatchObject({ status: 503, code: 'SMS_PROVIDER_UNAVAILABLE' });
  });
});

describe('SandboxSmsOtpProvider', () => {
  it('keeps today’s behaviour: devOtp returned, cooldown, wrong/lock/expired messages', async () => {
    const p = new SandboxSmsOtpProvider();
    const sent = await p.send('c1', '+919876543210');
    expect(sent).toMatchObject({ state: 'PENDING', expiresInSeconds: 600 });
    expect(sent.devOtp).toMatch(/^\d{6}$/);
    expect(await errOf(p.send('c1', '+919876543210'))).toMatchObject({ status: 400, message: 'Please wait before requesting another OTP.' });
    expect(await errOf(p.check('c2', '', '000000'))).toMatchObject({ status: 400, message: 'No pending OTP found. Request a new one.' });
    const wrong = sent.devOtp === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect(await errOf(p.check('c1', '', wrong))).toMatchObject({ message: 'Incorrect OTP.' });
    expect(await errOf(p.check('c1', '', wrong))).toMatchObject({ message: 'Too many incorrect attempts. Request a new OTP after the cooldown.' });
    expect(await errOf(p.check('c1', '', sent.devOtp!))).toMatchObject({ message: 'Too many incorrect attempts. Request a new OTP after the cooldown.' });
  });

  it('approves the right code', async () => {
    const p = new SandboxSmsOtpProvider();
    const sent = await p.send('c1', '');
    expect(await p.check('c1', '', sent.devOtp!)).toBe('approved');
  });
});
