/** Email verification lifecycle (technical-design.md §5.1). */
export enum EmailVerificationState {
  PENDING = 'PENDING',
  VERIFIED = 'VERIFIED',
  EXPIRED = 'EXPIRED',
}

/** Mobile OTP verification lifecycle (technical-design.md §5.2). */
export enum MobileVerificationState {
  PENDING = 'PENDING',
  VERIFIED = 'VERIFIED',
  LOCKED = 'LOCKED',
}

export interface EmailVerificationRecord {
  token: string;
  state: EmailVerificationState;
  expiresAt: Date;
}

export interface MobileVerificationRecord {
  otp: string;
  state: MobileVerificationState;
  expiresAt: Date;
  attempts: number;
  lastSentAt: Date;
}
