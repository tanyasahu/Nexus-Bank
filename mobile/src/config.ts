/**
 * App configuration (TD §6). The Android emulator reaches the host machine
 * at 10.0.2.2. For a physical phone on the same Wi-Fi, change these to the
 * PC's LAN address and add that host to
 * android/app/src/debug/res/xml/network_security_config.xml.
 */
export const API_URL = 'http://10.0.2.2:3001';

/** The web app, for things the mobile app sends customers to (onboarding, password reset). */
export const WEB_URL = 'http://10.0.2.2:3000';
