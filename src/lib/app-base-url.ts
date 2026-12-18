export const APP_BASE_URL_ENV_VAR_NAME = "ds_DecisionFlowAppBaseUrl";

const SAFE_ID_SEGMENT_PATTERN = /^[0-9a-zA-Z_-]+$/;

export type AppBaseUrlStatus =
  | {
      state: "ok";
      definitionId: string;
      valueId?: string;
      configuredUrl: string;
      expectedUrl: string | null;
    }
  | {
      state: "missing";
      definitionId: string;
      valueId?: string;
      expectedUrl: string | null;
    }
  | {
      state: "mismatch";
      definitionId: string;
      valueId?: string;
      configuredUrl: string;
      expectedUrl: string;
    }
  | {
      state: "definition-missing";
      expectedUrl: string | null;
    }
  | {
      state: "error";
      message: string;
      expectedUrl: string | null;
    };

/**
 * Power Apps 実行コンテキストの環境 ID・アプリ ID から、末尾スラッシュなしの再生 URL を組み立てる。
 */
export function buildAppBaseUrl(
  environmentId?: string | null,
  appId?: string | null,
): string | null {
  const env = environmentId?.trim();
  const app = appId?.trim();
  if (!env || !app) return null;
  if (!SAFE_ID_SEGMENT_PATTERN.test(env) || !SAFE_ID_SEGMENT_PATTERN.test(app)) {
    return null;
  }
  return `https://apps.powerapps.com/play/e/${env}/app/${app}`;
}

export function normalizeAppBaseUrl(url?: string | null): string | null {
  const trimmed = url?.trim().replace(/\/+$/, "");
  return trimmed ? trimmed : null;
}

export function evaluateAppBaseUrlStatus(input: {
  definitionId?: string | null;
  valueId?: string | null;
  value?: string | null;
  defaultValue?: string | null;
  expectedUrl: string | null;
}): AppBaseUrlStatus {
  const definitionId = input.definitionId?.trim();
  if (!definitionId) {
    return {
      state: "definition-missing",
      expectedUrl: input.expectedUrl,
    };
  }

  const configuredUrl =
    normalizeAppBaseUrl(input.value) ?? normalizeAppBaseUrl(input.defaultValue);
  const valueId = input.valueId?.trim() || undefined;

  if (!configuredUrl) {
    return {
      state: "missing",
      definitionId,
      valueId,
      expectedUrl: input.expectedUrl,
    };
  }

  if (
    input.expectedUrl &&
    configuredUrl.toLowerCase() !== input.expectedUrl.toLowerCase()
  ) {
    return {
      state: "mismatch",
      definitionId,
      valueId,
      configuredUrl,
      expectedUrl: input.expectedUrl,
    };
  }

  return {
    state: "ok",
    definitionId,
    valueId,
    configuredUrl,
    expectedUrl: input.expectedUrl,
  };
}
