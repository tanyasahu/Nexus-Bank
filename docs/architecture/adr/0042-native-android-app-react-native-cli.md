# ADR-0042: Native mobile app in bare React Native CLI (Android first) for UPI

- Status: Accepted, owner-chosen (amends ADR-0013 §2)
- Date: 2026-12-02
- Module: 08 UPI transactions

## Context
ADR-0013 §2 said "Mobile = responsive web … No native app". The owner now
wants a mobile app where the customer signs in and pays via UPI, including
scanning QR codes with the camera (Module 08 BR §1). The SOW fixes the
stack to Next.js/React/TS for the frontend; a native app adds a stack and
needs this ADR. The owner chose the bare React Native CLI over Expo.

## Decision
1. **New app in `mobile/`**: React Native CLI (bare), TypeScript, same
   repo. ADR-0013 §2 is amended: the responsive web app stays; the native
   app is added for the customer UPI journey, not a full port of the web.
2. **Android first.** Development is on Windows; iOS builds need macOS and
   Xcode, so iOS is out of scope until a Mac is available. Code stays
   platform-neutral.
3. **Libraries** (one per need): React Navigation (native stack),
   `react-native-vision-camera` with its add-on
   `react-native-vision-camera-barcode-scanner` (QR scanning),
   `react-native-qrcode-svg` (My QR), `@react-native-clipboard/clipboard`
   (Copy UPI ID), `react-native-keychain` is **not** used — no secrets are stored
   on the device (§4).
4. **Auth: same session cookies as the web.** The app calls the existing
   `POST /auth/login`; Android's native cookie store keeps the httpOnly
   session cookies (sandbox or Keycloak mode, ADR-0040) and sends them on
   every request. No new auth path, no tokens in app storage. API base URL
   is config (`http://10.0.2.2:3001` for the Android emulator).
5. **Design:** tokens and layout from the canvas mobile artboards
   (`MobileDashboard`, `MobileComfort`) and the UPI screens in `Payments`.
6. **Testing** (ADR-0008 applies): Jest + React Native Testing Library for
   screens and flows with a mocked API (no device needed); Maestro flows
   for on-device end-to-end against a live sandbox backend (needs the
   Android SDK and an emulator).

## Why
The owner wants a real phone experience (camera QR, PIN pad) and chose bare
React Native for full native control. Reusing the cookie session keeps one
identity path, which ADR-0040 already hardened.

## Advantages
- Real mobile UPI journey, camera QR scanning, native PIN pad.
- No change to auth; backend stays one API for web and mobile.
- Shares TypeScript types and conventions with the web app.

## Disadvantages
- A second frontend codebase to keep in step with the API (the UPI
  sequence diagram, `docs/modules/upi/upi-flow.md`, guards this).
- Bare RN needs the Android SDK, Gradle and an emulator or device; none is
  installed on the dev machine yet.
- No iOS until a Mac is available.
- Relies on the native cookie store; if it misbehaves, a bearer-token path
  needs a new ADR.

## Related
[ADR-0013](0013-comfort-mode-responsive-build-order.md),
[ADR-0040](0040-oidc-sessions-in-cookies.md),
[ADR-0043](0043-simulated-upi-rail-and-scope.md),
[Module 08 BR](../../modules/upi/business-requirements.md)
