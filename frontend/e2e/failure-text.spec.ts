import { test, expect } from "@playwright/test";
import { actionFailureText } from "../components/products/ui";

const CODES = [
  "ACCOUNT_NOT_ELIGIBLE", "ACCOUNT_CLOSED", "PREMATURE_NOT_ALLOWED", "AMOUNT_OUT_OF_RANGE", "TENURE_OUT_OF_RANGE",
  "AMOUNT_TOO_LOW", "AMOUNT_TOO_HIGH", "INSTALMENT_STEP", "PAYOUT_NOT_ALLOWED", "CARD_EXISTS",
];

test("every known failure code has plain wording, not the generic code echo", () => {
  for (const c of CODES) {
    const t = actionFailureText(c);
    expect(t, c).not.toContain(c.replace(/_/g, " ").toLowerCase());
    expect(t, c).toMatch(/Nothing was/);
  }
  expect(actionFailureText("WEIRD_CODE")).toContain("weird code");
  expect(actionFailureText(null)).toBe("It didn’t go through. Nothing was taken.");
});
