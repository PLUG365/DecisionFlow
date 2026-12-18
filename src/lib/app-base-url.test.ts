import { describe, expect, it } from "vitest";

import {
  buildAppBaseUrl,
  evaluateAppBaseUrlStatus,
  normalizeAppBaseUrl,
} from "./app-base-url";

describe("buildAppBaseUrl", () => {
  it("builds a Power Apps play URL without a trailing slash for GUID and Default environments", () => {
    expect(
      buildAppBaseUrl(
        "a915a5b5-dda2-e1fd-b5e1-f0fade719fbb",
        "d441184b-18d4-4c0f-95ab-88d77fd8791f",
      ),
    ).toBe(
      "https://apps.powerapps.com/play/e/a915a5b5-dda2-e1fd-b5e1-f0fade719fbb/app/d441184b-18d4-4c0f-95ab-88d77fd8791f",
    );

    expect(
      buildAppBaseUrl(
        "Default-11111111-2222-3333-4444-555555555555",
        "d441184b-18d4-4c0f-95ab-88d77fd8791f",
      ),
    ).toBe(
      "https://apps.powerapps.com/play/e/Default-11111111-2222-3333-4444-555555555555/app/d441184b-18d4-4c0f-95ab-88d77fd8791f",
    );
  });

  it("returns null when ids are missing or malformed", () => {
    expect(buildAppBaseUrl("", "app-1")).toBeNull();
    expect(buildAppBaseUrl("env-1", undefined)).toBeNull();
    expect(buildAppBaseUrl("env/1", "app-1")).toBeNull();
  });
});

describe("normalizeAppBaseUrl", () => {
  it("trims whitespace and strips trailing slashes", () => {
    expect(
      normalizeAppBaseUrl("  https://apps.powerapps.com/play/e/env/app/id///  "),
    ).toBe("https://apps.powerapps.com/play/e/env/app/id");
    expect(normalizeAppBaseUrl("   ")).toBeNull();
  });
});

describe("evaluateAppBaseUrlStatus", () => {
  const expectedUrl = "https://apps.powerapps.com/play/e/env-1/app/app-1";

  it("detects missing definition, missing value, mismatch, and ok states", () => {
    expect(
      evaluateAppBaseUrlStatus({ definitionId: null, expectedUrl }),
    ).toEqual({
      state: "definition-missing",
      expectedUrl,
    });

    expect(
      evaluateAppBaseUrlStatus({
        definitionId: "def-1",
        value: "",
        defaultValue: "",
        expectedUrl,
      }),
    ).toEqual({
      state: "missing",
      definitionId: "def-1",
      valueId: undefined,
      expectedUrl,
    });

    expect(
      evaluateAppBaseUrlStatus({
        definitionId: "def-1",
        valueId: "val-1",
        value: "https://apps.powerapps.com/play/e/other-env/app/other-app/",
        expectedUrl,
      }),
    ).toEqual({
      state: "mismatch",
      definitionId: "def-1",
      valueId: "val-1",
      configuredUrl: "https://apps.powerapps.com/play/e/other-env/app/other-app",
      expectedUrl,
    });

    expect(
      evaluateAppBaseUrlStatus({
        definitionId: "def-1",
        valueId: "val-1",
        value: `${expectedUrl.toUpperCase()}/`,
        expectedUrl,
      }),
    ).toEqual({
      state: "ok",
      definitionId: "def-1",
      valueId: "val-1",
      configuredUrl: expectedUrl.toUpperCase(),
      expectedUrl,
    });
  });

  it("treats configured value as ok when expectedUrl cannot be detected", () => {
    expect(
      evaluateAppBaseUrlStatus({
        definitionId: "def-1",
        defaultValue: expectedUrl,
        expectedUrl: null,
      }),
    ).toEqual({
      state: "ok",
      definitionId: "def-1",
      valueId: undefined,
      configuredUrl: expectedUrl,
      expectedUrl: null,
    });
  });
});
