/**
 * CORS for the browser frontend. The audit CSV download reads Content-Disposition (file name)
 * and X-Export-Truncated, which browsers hide from cross-origin fetches unless exposed.
 */
export function corsOptions() {
  return {
    origin: process.env.FRONTEND_URL ?? 'http://localhost:3000',
    credentials: true,
    exposedHeaders: ['Content-Disposition', 'X-Export-Truncated'],
  };
}
