# NEXUS UPI (mobile)

Module 08 UPI app: bare React Native CLI, TypeScript, Android first
(ADR-0042). Sandbox only: the NEXUS backend is the whole "UPI network"
(ADR-0043). Specs: `docs/modules/upi/`, flow: `docs/modules/upi/upi-flow.md`.

- React Native 0.86.3 (newest stable that runs on Node 20.19; 0.87+ need Node 22)
- Sign-in is the existing cookie session (`POST /auth/login`); Android's cookie
  store keeps the httpOnly cookie. Nothing is stored on the device.
- API base URL: `src/config.ts` (`http://10.0.2.2:3001` = the PC from the emulator).

## Tests (no device needed)

```sh
cd mobile
npm install
npx tsc --noEmit
npx jest
```

Jest + React Native Testing Library run every screen and the main flows
against a mocked API (`test-utils/mockApi.ts`); native modules are mocked in
`jest/setup.js`.

## Run on an Android emulator (needs Android Studio)

1. Install Android Studio; in SDK Manager install Android SDK Platform 36,
   Build-Tools 36, NDK 27.1.12297006, CMake, and an emulator image (API 35/36, x86_64).
2. Set `ANDROID_HOME` (usually `%LOCALAPPDATA%\Android\Sdk`) and add
   `%ANDROID_HOME%\platform-tools` and `%ANDROID_HOME%\emulator` to `PATH`.
3. Start the sandbox backend on the PC (port 3001) and an emulator, then:

```sh
cd mobile
npx react-native doctor          # should be all green
npm start                        # Metro, in one terminal
npx react-native run-android     # in another
```

Physical phone: put the PC's LAN IP in `src/config.ts` and in
`android/app/src/debug/res/xml/network_security_config.xml`, or use
`adb reverse tcp:3001 tcp:3001` and `http://localhost:3001`.

## On-device flows (Maestro)

Install Maestro (`https://maestro.mobile.dev`), start the backend and the app on
the emulator, then (values are your sandbox demo customers):

```sh
maestro test e2e/maestro/set-pin.yaml -e PAYER_ID=... -e PAYER_PASSWORD=... -e CARD_LAST4=.... -e CARD_EXPIRY=MM/YY -e UPI_PIN=......
maestro test e2e/maestro/login-and-pay.yaml -e PAYER_ID=... -e PAYER_PASSWORD=... -e PAYEE_ID=... -e PAYEE_PASSWORD=... -e PAYEE_UPI=name@nxbk -e UPI_PIN=...... -e API_URL=http://localhost:3001
```
