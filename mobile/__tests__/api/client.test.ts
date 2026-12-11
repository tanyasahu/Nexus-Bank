import { ApiError, request } from '../../src/api/client';
import { API_URL } from '../../src/config';

const mockFetch = jest.fn();
beforeEach(() => {
  mockFetch.mockReset();
  (globalThis as any).fetch = mockFetch;
});

const res = (status: number, body?: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
});

describe('request', () => {
  it('defaults to the Android emulator host', () => {
    expect(API_URL).toBe('http://10.0.2.2:3001');
  });

  it('sends JSON with the session cookie and returns the body', async () => {
    mockFetch.mockResolvedValue(res(200, { ok: 1 }));
    await expect(request('/upi/limits')).resolves.toEqual({ ok: 1 });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('http://10.0.2.2:3001/upi/limits');
    expect(init.credentials).toBe('include');
    expect(init.method).toBe('GET');
    expect(init.headers.Accept).toBe('application/json');
  });

  it('sends the Idempotency-Key header and a JSON body', async () => {
    mockFetch.mockResolvedValue(res(201, {}));
    await request('/upi/payments', { method: 'POST', body: { a: 1 }, idempotencyKey: 'k-1' });
    const [, init] = mockFetch.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBe('k-1');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"a":1}');
  });

  it('turns a 422 rule error into ApiError with code, message and details', async () => {
    mockFetch.mockResolvedValue(
      res(422, { statusCode: 422, error: 'Unprocessable Entity', code: 'UPI_PIN_INVALID', message: 'Incorrect UPI PIN. 2 attempt(s) left.', attemptsLeft: 2 }),
    );
    const err = await request<never>('/upi/payments/x/authorize', { method: 'POST' }).catch((e: ApiError) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.code).toBe('UPI_PIN_INVALID');
    expect(err.message).toBe('Incorrect UPI PIN. 2 attempt(s) left.');
    expect(err.details).toEqual({ attemptsLeft: 2 });
  });

  it('joins validation messages from a 400', async () => {
    mockFetch.mockResolvedValue(res(400, { statusCode: 400, message: ['Enter a 6-digit UPI PIN.'], error: 'Bad Request' }));
    const err = await request<never>('/upi/pin', { method: 'POST' }).catch((e: ApiError) => e);
    expect(err.status).toBe(400);
    expect(err.message).toBe('Enter a 6-digit UPI PIN.');
  });

  it('flags not-activated 403s', async () => {
    mockFetch.mockResolvedValue(res(403, { statusCode: 403, message: 'Account is not activated; banking features are unavailable.' }));
    const err = await request<never>('/upi/handles').catch((e: ApiError) => e);
    expect(err.status).toBe(403);
    expect(err.notActivated).toBe(true);
    expect(err.signedOut).toBe(false);
  });

  it('treats 401 and "no authenticated customer" 403 as signed out', async () => {
    mockFetch.mockResolvedValueOnce(res(403, { statusCode: 403, message: 'No authenticated customer on request.' }));
    const a = await request<never>('/upi/handles').catch((e: ApiError) => e);
    expect(a.signedOut).toBe(true);
    expect(a.notActivated).toBe(false);
    mockFetch.mockResolvedValueOnce(res(401, { statusCode: 401, message: 'Unauthorized' }));
    const b = await request<never>('/upi/handles').catch((e: ApiError) => e);
    expect(b.signedOut).toBe(true);
  });

  it('wraps a network failure', async () => {
    mockFetch.mockRejectedValue(new TypeError('Network request failed'));
    const err = await request<never>('/upi/handles').catch((e: ApiError) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.code).toBe('NETWORK');
  });

  it('returns undefined for an empty body', async () => {
    mockFetch.mockResolvedValue(res(200));
    await expect(request('/auth/logout', { method: 'POST' })).resolves.toBeUndefined();
  });
});
