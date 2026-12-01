import { AppError } from "../errors/app-error.ts";
import { resolveHostSecret } from "./host-secret.ts";

const defaultListenPort = 7224;
const invalidFeatureFlagMessage = "invalid feature flag";

type FeatureReview = "manual" | "auto" | "approval";
type FeatureReviewCadence = "once" | "every_push";
type FeatureDescribe = "off" | "manual" | "auto";
type FeatureAsk = "off" | "manual";
type FeatureTriage = "off" | "manual";
type FeatureVerification = "off" | "manual" | "auto";

export type Config = {
  port: number;
  role: "web" | "worker" | "all";
  autoMigrate: boolean;
  databaseUrl: string;
  webhookSecret: string | undefined;
  featureReview: FeatureReview;
  featureReviewCadence: FeatureReviewCadence;
  featureDescribe: FeatureDescribe;
  featureAsk: FeatureAsk;
  featureTriage: FeatureTriage;
  featureVerification: FeatureVerification;
  featureTitleRewrite: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const featureReview = readFeatureReview(env.FEATURE_REVIEW);
  const featureReviewCadence = readFeatureReviewCadence(env.FEATURE_REVIEW_CADENCE);
  rejectEveryPushManualReview(featureReview, featureReviewCadence);
  const role = readRole(env.ROLE);
  return {
    port: readListenPort(env.PORT),
    role,
    autoMigrate: readAutoMigrate(env.AUTO_MIGRATE),
    databaseUrl: readDatabaseUrl(resolveHostSecret(env, "DATABASE_URL", true)),
    webhookSecret: resolveHostSecret(env, "WEBHOOK_SECRET", role !== "worker"),
    featureReview,
    featureReviewCadence,
    featureDescribe: readFeatureDescribe(env.FEATURE_DESCRIBE),
    featureAsk: readFeatureAsk(env.FEATURE_ASK),
    featureTriage: readFeatureTriage(env.FEATURE_TRIAGE),
    featureVerification: readFeatureVerification(env.FEATURE_VERIFICATION),
    featureTitleRewrite: readFeatureTitleRewrite(env.FEATURE_TITLE_REWRITE),
  };
}

function throwInvalidFeatureFlag(): never {
  throw new AppError("invalid_feature_flag", invalidFeatureFlagMessage);
}

function readFeatureReview(value: string | undefined): FeatureReview {
  if (value === undefined) {
    return "approval";
  }
  if (value === "manual") {
    return "manual";
  }
  if (value === "auto") {
    return "auto";
  }
  if (value === "approval") {
    return "approval";
  }
  throwInvalidFeatureFlag();
}

function readFeatureReviewCadence(value: string | undefined): FeatureReviewCadence {
  if (value === undefined) {
    return "once";
  }
  if (value === "once") {
    return "once";
  }
  if (value === "every_push") {
    return "every_push";
  }
  throwInvalidFeatureFlag();
}

function rejectEveryPushManualReview(review: FeatureReview, cadence: FeatureReviewCadence): void {
  if (review === "manual" && cadence === "every_push") {
    throwInvalidFeatureFlag();
  }
}

function readFeatureDescribe(value: string | undefined): FeatureDescribe {
  if (value === undefined) {
    return "auto";
  }
  if (value === "off") {
    return "off";
  }
  if (value === "manual") {
    return "manual";
  }
  if (value === "auto") {
    return "auto";
  }
  throwInvalidFeatureFlag();
}

function readFeatureAsk(value: string | undefined): FeatureAsk {
  if (value === undefined) {
    return "manual";
  }
  if (value === "off") {
    return "off";
  }
  if (value === "manual") {
    return "manual";
  }
  throwInvalidFeatureFlag();
}

function readFeatureTriage(value: string | undefined): FeatureTriage {
  if (value === undefined) {
    return "off";
  }
  if (value === "off") {
    return "off";
  }
  if (value === "manual") {
    return "manual";
  }
  throwInvalidFeatureFlag();
}

function readFeatureVerification(value: string | undefined): FeatureVerification {
  if (value === undefined) {
    return "off";
  }
  if (value === "off") {
    return "off";
  }
  if (value === "manual") {
    return "manual";
  }
  if (value === "auto") {
    return "auto";
  }
  throwInvalidFeatureFlag();
}

function readFeatureTitleRewrite(value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  throwInvalidFeatureFlag();
}

function readListenPort(portText: string | undefined): number {
  if (portText === undefined) {
    return defaultListenPort;
  }
  return parseListenPort(portText);
}

function parseListenPort(portText: string): number {
  if (/^[1-9]\d*$/.test(portText)) {
    const port = Number(portText);
    if (Number.isSafeInteger(port) && port <= 65535) {
      return port;
    }
  }
  throw new AppError("invalid_config", "invalid PORT");
}

function readRole(role: string | undefined): "web" | "worker" | "all" {
  if (role === undefined || role === "web") {
    return "web";
  }
  if (role === "worker" || role === "all") {
    return role;
  }
  throw new AppError("invalid_config", "invalid ROLE");
}

function readAutoMigrate(value: string | undefined): boolean {
  if (value === undefined || value === "false") {
    return false;
  }
  if (value === "true") {
    return true;
  }
  throw new AppError("invalid_config", "invalid AUTO_MIGRATE");
}

function readDatabaseUrl(databaseUrl: string | undefined): string {
  try {
    if (
      databaseUrl === undefined ||
      [...databaseUrl].some(
        (character) => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
      )
    ) {
      throw new Error();
    }
    const url = new URL(databaseUrl);
    if (
      (url.protocol !== "postgres:" && url.protocol !== "postgresql:") ||
      url.hostname.length === 0 ||
      url.pathname.length <= 1 ||
      url.hash.length !== 0
    ) {
      throw new Error();
    }
    return databaseUrl;
  } catch {
    throw new AppError("invalid_config", "invalid DATABASE_URL");
  }
}
