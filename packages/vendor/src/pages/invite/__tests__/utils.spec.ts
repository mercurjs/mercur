import { describe, expect, test } from "vitest";

import { shouldStartInSignInMode, shouldSwitchToSignInOnError } from "../utils";

describe("invite page helpers", () => {
  describe("shouldStartInSignInMode", () => {
    test("returns true when existing_member is true", () => {
      expect(
        shouldStartInSignInMode({ existing_member: true, existing_identity: false }),
      ).toBe(true);
    });

    test("returns true when existing_identity is true even if existing_member is false", () => {
      expect(
        shouldStartInSignInMode({ existing_member: false, existing_identity: true }),
      ).toBe(true);
    });

    test("returns false when neither member nor identity exists", () => {
      expect(
        shouldStartInSignInMode({ existing_member: false, existing_identity: false }),
      ).toBe(false);
      expect(shouldStartInSignInMode({ existing_member: false })).toBe(false);
    });
  });

  describe("shouldSwitchToSignInOnError", () => {
    test("returns true on 401 during registration auth step", () => {
      expect(
        shouldSwitchToSignInOnError({
          status: 401,
          step: "auth",
          isSignInMode: false,
        }),
      ).toBe(true);
    });

    test("returns false when already in sign-in mode or on non-auth steps", () => {
      expect(
        shouldSwitchToSignInOnError({
          status: 401,
          step: "auth",
          isSignInMode: true,
        }),
      ).toBe(false);
      expect(
        shouldSwitchToSignInOnError({
          status: 401,
          step: "accept",
          isSignInMode: false,
        }),
      ).toBe(false);
      expect(
        shouldSwitchToSignInOnError({
          status: 400,
          step: "auth",
          isSignInMode: false,
        }),
      ).toBe(false);
    });
  });
});
