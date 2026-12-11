/**
 * Static guards for ADR-0042 §4 and the module's hard rules: no logging (a PIN
 * must never be logged) and no on-device storage of credentials.
 */
import fs from 'fs';
import path from 'path';

const SRC = path.join(__dirname, '..', 'src');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e: fs.Dirent) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const sources = files(SRC).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => ({ f, text: fs.readFileSync(f, 'utf8') }));

describe('source guards', () => {
  it('has sources to check', () => expect(sources.length).toBeGreaterThan(10));

  it('never calls console.* (nothing that could log a PIN or OTP)', () => {
    expect(sources.filter((s) => /\bconsole\.\w+\(/.test(s.text)).map((s) => s.f)).toEqual([]);
  });

  it('never stores anything on the device', () => {
    const banned = /AsyncStorage|react-native-keychain|EncryptedStorage|SecureStore|MMKV|localStorage/;
    expect(sources.filter((s) => banned.test(s.text)).map((s) => s.f)).toEqual([]);
  });

  it('every money-moving call takes an Idempotency-Key', () => {
    const upi = sources.find((s) => s.f.endsWith(path.join('api', 'upi.ts')))!.text;
    for (const call of ['createPayment', 'authorize', 'createCollect', 'approveCollect']) {
      expect(upi).toMatch(new RegExp(`${call}: \\([^)]*idempotencyKey: string,?\\s*\\)`));
    }
  });

  it('talks only to the NEXUS backend', () => {
    const urls = sources.flatMap((s) => s.text.match(/https?:\/\/[^\s'"`)]+/g) ?? []);
    expect(new Set(urls)).toEqual(new Set(['http://10.0.2.2:3001', 'http://10.0.2.2:3000']));
  });
});
