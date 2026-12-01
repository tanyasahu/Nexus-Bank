# ADR-0041: Twilio Verify for the onboarding mobile OTP, with a trial-credit guard

- Status: Accepted
- Date: 2026-11-27
- Module: 07 Real identity

## Context
ADR-0038 makes the onboarding mobile OTP real through Twilio Verify, on a
trial account, using free credit only. Today `VerificationService` generates
the OTP itself and keeps it in an in-memory Map.

## Decision
1. **Provider interface.** `SmsOtpProvider` has `send(customerId, e164)` and
   `check(e164, code) → 'approved' | 'wrong' | 'expired'`. There are two
   implementations, `SandboxSmsOtpProvider` (today's in-memory logic and
   `devOtp`) and `TwilioVerifyProvider`, chosen by `SMS_OTP_PROVIDER`.
2. **Twilio calls** use plain `fetch` with HTTP Basic auth (account SID and
   auth token), so no SDK dependency:
   - `POST {TWILIO_VERIFY_BASE_URL}/v2/Services/{TWILIO_VERIFY_SERVICE_SID}/Verifications`
     with form fields `To`, `Channel=sms`.
   - `POST …/VerificationCheck` with form fields `To`, `Code`. A response status
     of `approved` means correct; `pending` means wrong; HTTP 404 means
     expired, already used, or out of attempts.

   The base URL is configurable so the integration test can point it at a
   local fake.
3. **Numbers:** stored mobiles are 10-digit Indian numbers. The E.164 form is
   `MOBILE_COUNTRY_CODE` (default `+91`) + mobile.
4. **Twilio owns the code, its expiry and its attempt limit.** We keep our
   30-second resend cooldown and a **daily send cap** (`TWILIO_DAILY_SEND_CAP`,
   default 10, counted in memory, reset at local midnight). Reaching the cap
   returns 429 `OTP_DAILY_CAP_REACHED`.
5. **Plain errors with stable codes** (rule: 4xx + `code`):

   | Situation | Response |
   |---|---|
   | Trial account, number not verified (Twilio 21608) | 400 `MOBILE_NOT_ALLOWED_ON_TRIAL` |
   | Twilio rate limit (60203, or HTTP 429) | 429 `OTP_RATE_LIMITED` |
   | Twilio unreachable or misconfigured | 503 `SMS_PROVIDER_UNAVAILABLE` |
   | Wrong code | 400 "Incorrect OTP." (same as today) |
   | Expired | 400 "OTP expired. Request a new one." |

6. **No `devOtp`** is ever returned in twilio mode.

## Why
- Twilio Verify handles code generation, delivery, expiry and attempt counting,
  so our side shrinks to two HTTP calls.
- The cap and cooldown protect the free credit from a stuck button or a script.

## Advantages
- The SMS is real, with no cost beyond trial credit and no code stored on our side.
- The sandbox path is untouched, so all existing tests and Playwright specs
  still pass in sandbox mode.

## Disadvantages
- **The daily cap is in memory.** It resets when the backend restarts and isn't
  shared across instances. Redis is the obvious home if it ever matters.
- **Pending verification state lives at Twilio.** If the backend restarts
  mid-verification, nothing on our side is lost, but our cooldown map resets.
- **Trial accounts text only Verified Caller IDs** (as far as we know; confirm
  in the Twilio console). Any other number gets `MOBILE_NOT_ALLOWED_ON_TRIAL`.
- **Indian SMS delivery** goes through Twilio's registered sender routes.
  Delivery delays on trial accounts are possible and outside our control.

## Related
- [ADR-0038](0038-real-identity-and-contact-verification.md),
  [ADR-0009](0009-secrets-management.md)
- Customer-identity technical design §5.2 (mobile verification state machine)
