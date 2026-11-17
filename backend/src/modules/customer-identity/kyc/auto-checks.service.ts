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

interface PersonalInfo {
  nameOnPan?: string;
  nameOnAadhaar?: string;
  dateOfBirth?: string;
  loanAmountRequested?: number;
  age?: number;
}

interface AddressInfo {
  current?: string;
  permanent?: string;
}

interface DocumentMeta {
  filename?: string;
  sizeBytes?: number;
}

const ALLOWED_DOC_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];
const MAX_DOC_SIZE_BYTES = 10 * 1024 * 1024; // 10MB sandbox limit
const NAME_SIMILARITY_THRESHOLD = 0.8;
const ADDRESS_SIMILARITY_THRESHOLD = 0.6;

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

  /** Seeded pseudo-random face-match % — stable per submission id, for demo realism, never biometric. */
  private seededFaceMatchPercent(seed: string): number {
    const hash = crypto.createHash('sha256').update(seed).digest();
    const n = hash.readUInt16BE(0); // 0..65535
    // Map into a plausible 55-99 range.
    return 55 + (n % 45);
  }

  run(submissionId: string, personalInfo: PersonalInfo, address: AddressInfo, documents: DocumentMeta[]): AutoCheckResult {
    const failures: AutoCheckFailure[] = [];
    let passed = 0;
    const checks = ['NAME_MATCH', 'DOCUMENT_FORMAT', 'FACE_MATCH', 'ADDRESS_CONSISTENCY', 'RISK_FLAG'];

    // 1. Name match (PAN vs Aadhaar sample fields).
    const nameSimilarity = this.stringSimilarity(personalInfo.nameOnPan ?? '', personalInfo.nameOnAadhaar ?? '');
    if (nameSimilarity >= NAME_SIMILARITY_THRESHOLD) {
      passed += 1;
    } else {
      failures.push({ check: 'NAME_MATCH', reason: 'Name mismatch PAN vs Aadhaar' });
    }

    // 2. Document format sanity check.
    const badDoc = documents.find((doc) => {
      const ext = (doc.filename ?? '').split('.').pop()?.toLowerCase();
      const tooLarge = (doc.sizeBytes ?? 0) > MAX_DOC_SIZE_BYTES;
      return !ext || !ALLOWED_DOC_EXTENSIONS.includes(ext) || tooLarge;
    });
    if (documents.length > 0 && !badDoc) {
      passed += 1;
    } else {
      failures.push({ check: 'DOCUMENT_FORMAT', reason: badDoc ? `Unsupported or oversized document: ${badDoc.filename ?? 'unknown'}` : 'No documents submitted' });
    }

    // 3. Face match % — seeded pseudo-random, never real biometrics.
    const faceMatchPercent = this.seededFaceMatchPercent(submissionId);
    if (faceMatchPercent >= 80) {
      passed += 1;
    } else {
      failures.push({ check: 'FACE_MATCH', reason: `Face match ${faceMatchPercent}% (below 80%)` });
    }

    // 4. Address consistency.
    const addressSimilarity = this.stringSimilarity(address.current ?? '', address.permanent ?? '');
    if (!address.current || !address.permanent || addressSimilarity >= ADDRESS_SIMILARITY_THRESHOLD) {
      passed += 1;
    } else {
      failures.push({ check: 'ADDRESS_CONSISTENCY', reason: 'Current and permanent address differ significantly' });
    }

    // 5. Risk flags — simple rule against sample fields, advisory only.
    const riskFlags: string[] = [];
    if ((personalInfo.loanAmountRequested ?? 0) > 2_500_000) {
      riskFlags.push('High-value applicant (> 25L)');
    }
    if ((personalInfo.age ?? 0) >= 60) {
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
