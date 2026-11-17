import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

export interface AutoCheckFailure {
  check: string;
  reason: string;
}

export interface AutoCheckResult {
  passed: number;
  total: number;
  failures: AutoCheckFailure[];
  faceMatchPercent: number;
  riskFlags: string[];
}

/**
 * Field names here match exactly what frontend/app/onboarding/kyc/[step]/
 * page.tsx actually collects and sends — Phase 1 has no real file upload,
 * just a handful of sample ID-number and address fields (see
 * technical-design.md §4, which documents the check behavior; the field
 * shapes below are the ground truth of what's actually submitted).
 */
interface PersonalInfo {
  panName?: string;
  aadhaarName?: string;
  dob?: string;
}

interface AddressInfo {
  line1?: string;
  city?: string;
  pincode?: string;
}

interface DocumentNumbers {
  panNumber?: string;
  aadhaarNumber?: string;
}

const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/i;
const AADHAAR_PATTERN = /^\d{12}$/;
const PINCODE_PATTERN = /^\d{6}$/;
const NAME_SIMILARITY_THRESHOLD = 0.8;
const SENIOR_AGE_THRESHOLD = 60;

/**
 * Simulated KYC auto-checks (ADR-0007, technical-design.md §4).
 *
 * Every check here is deterministic and driven entirely by the sample
 * fields the customer submitted, or by a seeded pseudo-random value for
 * face-match — NEVER a real biometric comparison, document-verification
 * API, or credit-bureau/identity-verification call (SOW §7). Results are
 * advisory input to the admin queue only; they never change KycStatus
 * themselves — only an admin's approve/reject/request-info action does
 * that (kyc-admin.service.ts).
 */
@Injectable()
export class AutoChecksService {
  /** Simple normalized Levenshtein-based string similarity, 0..1. */
  private stringSimilarity(a: string, b: string): number {
    const s1 = a.trim().toLowerCase();
    const s2 = b.trim().toLowerCase();
    if (s1 === s2) return 1;
    if (!s1.length || !s2.length) return 0;

    const dp: number[][] = Array.from({ length: s1.length + 1 }, () => new Array(s2.length + 1).fill(0));
    for (let i = 0; i <= s1.length; i++) dp[i][0] = i;
    for (let j = 0; j <= s2.length; j++) dp[0][j] = j;
    for (let i = 1; i <= s1.length; i++) {
      for (let j = 1; j <= s2.length; j++) {
        const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    const distance = dp[s1.length][s2.length];
    const maxLen = Math.max(s1.length, s2.length);
    return 1 - distance / maxLen;
  }

  private ageFromDob(dob?: string): number | undefined {
    if (!dob) return undefined;
    const birth = new Date(dob);
    if (Number.isNaN(birth.getTime())) return undefined;
    const now = new Date();
    let age = now.getFullYear() - birth.getFullYear();
    const hasHadBirthdayThisYear =
      now.getMonth() > birth.getMonth() ||
      (now.getMonth() === birth.getMonth() && now.getDate() >= birth.getDate());
    if (!hasHadBirthdayThisYear) age -= 1;
    return age;
  }

  /** Seeded pseudo-random face-match % — stable per submission id, for demo realism, never biometric. */
  private seededFaceMatchPercent(seed: string): number {
    const hash = crypto.createHash('sha256').update(seed).digest();
    const n = hash.readUInt16BE(0); // 0..65535
    // Map into a plausible 55-99 range.
    return 55 + (n % 45);
  }

  run(
    submissionId: string,
    personalInfo: PersonalInfo,
    address: AddressInfo,
    documents: DocumentNumbers,
  ): AutoCheckResult {
    const failures: AutoCheckFailure[] = [];
    let passed = 0;
    const checks = ['NAME_MATCH', 'DOCUMENT_FORMAT', 'FACE_MATCH', 'ADDRESS_CONSISTENCY', 'RISK_FLAG'];

    // 1. Name match (PAN vs Aadhaar sample fields).
    const nameSimilarity = this.stringSimilarity(personalInfo.panName ?? '', personalInfo.aadhaarName ?? '');
    if (nameSimilarity >= NAME_SIMILARITY_THRESHOLD) {
      passed += 1;
    } else {
      failures.push({ check: 'NAME_MATCH', reason: 'Name mismatch PAN vs Aadhaar' });
    }

    // 2. Document format sanity check — Phase 1 collects ID numbers only,
    // never a real file, so "format" means "plausibly shaped ID number."
    const panValid = PAN_PATTERN.test(documents.panNumber ?? '');
    const aadhaarValid = AADHAAR_PATTERN.test(documents.aadhaarNumber ?? '');
    if (panValid && aadhaarValid) {
      passed += 1;
    } else {
      const badOnes = [!panValid && 'PAN', !aadhaarValid && 'Aadhaar'].filter(Boolean).join(' and ');
      failures.push({ check: 'DOCUMENT_FORMAT', reason: `${badOnes || 'Document'} number format looks invalid` });
    }

    // 3. Face match % — seeded pseudo-random, never real biometrics.
    const faceMatchPercent = this.seededFaceMatchPercent(submissionId);
    if (faceMatchPercent >= 80) {
      passed += 1;
    } else {
      failures.push({ check: 'FACE_MATCH', reason: `Face match ${faceMatchPercent}% (below 80%)` });
    }

    // 4. Address completeness — Phase 1 collects one address only (no
    // current-vs-permanent distinction), so "consistency" here means all
    // required address fields were actually provided and well-formed.
    const addressComplete = Boolean(address.line1 && address.city) && PINCODE_PATTERN.test(address.pincode ?? '');
    if (addressComplete) {
      passed += 1;
    } else {
      failures.push({ check: 'ADDRESS_CONSISTENCY', reason: 'Address is incomplete or PIN code is invalid' });
    }

    // 5. Risk flags — simple rule against sample fields, advisory only.
    const riskFlags: string[] = [];
    const age = this.ageFromDob(personalInfo.dob);
    if (age !== undefined && age >= SENIOR_AGE_THRESHOLD) {
      riskFlags.push('Senior customer');
    }
    // Risk flags are informational, not pass/fail, so they don't affect
    // the passed/total count, matching "4 of 5 passed" style scoring from
    // the UI reference where risk flags render separately.
    passed += 1;

    return {
      passed,
      total: checks.length,
      failures,
      faceMatchPercent,
      riskFlags,
    };
  }
}
