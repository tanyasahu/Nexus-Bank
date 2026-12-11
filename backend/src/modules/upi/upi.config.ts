/**
 * Every Module 08 UPI rule value lives here and only here (ADR-0044,
 * technical-design §1). Money in paise.
 */
const rupees = (r: number) => BigInt(r) * 100n;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const UPI = {
  /** NEXUS's simulated UPI domain (ADR-0043 §1). */
  domain: 'nxbk',
  /** ₹1,00,000 per payment (ADR-0044 §3, design). */
  perPaymentPaise: rupees(1_00_000),
  /** ₹1,00,000 of UPI per IST day; also counts toward the overall daily limit (ADR-0015). */
  dailyPaise: rupees(1_00_000),
  /** ₹5,000 in total from an account in the 24 h after its PIN is set or reset. */
  coolingCapPaise: rupees(5_000),
  coolingWindowMs: 24 * HOUR,
  /** PIN policy (ADR-0044 §2). */
  pinLength: 6,
  maxPinAttempts: 3,
  pinLockMs: 24 * HOUR,
  /** AWAITING_PIN expires after 5 minutes; collect requests after 24 hours (ADR-0044 §4). */
  pinPromptTtlMs: 5 * MINUTE,
  collectTtlMs: 24 * HOUR,
  /** Simulated PROCESSING → SUCCESS / REVERSED delay (ADR-0044 §5). */
  settleDelayMs: 1 * MINUTE,
} as const;

/**
 * Sandbox magic amounts (ADR-0044 §5) are active unless UPI_SIMULATION=off.
 * Read at call time so tests can switch it.
 */
export const upiSimulationEnabled = () => (process.env.UPI_SIMULATION ?? 'on').trim().toLowerCase() !== 'off';
