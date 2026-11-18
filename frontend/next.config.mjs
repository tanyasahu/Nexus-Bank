/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Test-only: lets an e2e build on a non-3000 port reach the live backend
  // same-origin (the backend's CORS allows only FRONTEND_URL). Unset in normal builds.
  async rewrites() {
    const target = process.env.E2E_API_PROXY_TARGET;
    return target ? [{ source: "/api-proxy/:path*", destination: `${target}/:path*` }] : [];
  },
};

export default nextConfig;
