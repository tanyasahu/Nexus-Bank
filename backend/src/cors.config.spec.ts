import { corsOptions } from './cors.config';

describe('corsOptions', () => {
  it('exposes the export headers the admin console reads cross-origin', () => {
    const o = corsOptions();
    expect(o.credentials).toBe(true);
    expect(o.exposedHeaders).toEqual(expect.arrayContaining(['Content-Disposition', 'X-Export-Truncated']));
  });
});
