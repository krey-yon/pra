import { AppError } from "../errors/app-error.ts";

const defaultListenPort = 7224;
const defaultDatabaseUrl = "postgres://pra:pra@127.0.0.1:5433/pra";
const invalidFeatureFlagMessage = "invalid feature flag";

type FeatureReview = "manual" | "auto" | "approval";
type FeatureReviewCadence = "once" | "every_push";
type FeatureDescribe = "off" | "manual" | "auto";
type FeatureAsk = "off" | "manual";
type FeatureTriage = "off" | "manual";
type FeatureVerification = "off" | "manual" | "auto";

export type Config = {
  port: number;
  role: "web" | "worker";
  databaseUrl: string;
  featureReview: FeatureReview;
  featureReviewCadence: FeatureReviewCadence;
  featureDescribe: FeatureDescribe;
  featureAsk: FeatureAsk;
  featureTriage: FeatureTriage;
  featureVerification: FeatureVerification;
  featureTitleRewrite: boolean;
};

export function loadConfig(): Config {
  const featureReview = readFeatureReview(process.env.FEATURE_REVIEW);
  const featureReviewCadence = readFeatureReviewCadence(process.env.FEATURE_REVIEW_CADENCE);
  rejectEveryPushManualReview(featureReview, featureReviewCadence);
  return {
    port: readListenPort(process.env.PORT),
    role: readRole(process.env.ROLE),
    databaseUrl: readDatabaseUrl(process.env.DATABASE_URL),
    featureReview,
    featureReviewCadence,
    featureDescribe: readFeatureDescribe(process.env.FEATURE_DESCRIBE),
    featureAsk: readFeatureAsk(process.env.FEATURE_ASK),
    featureTriage: readFeatureTriage(process.env.FEATURE_TRIAGE),
    featureVerification: readFeatureVerification(process.env.FEATURE_VERIFICATION),
    featureTitleRewrite: readFeatureTitleRewrite(process.env.FEATURE_TITLE_REWRITE),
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

function readFeatureVerification(value: string | undefined): FeatureVerification {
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

function readFeatureTitleRewrite(value: string | undefined): boolean {
  if (value === undefined) {
    return true;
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
  if (isPositiveIntegerText(portText)) {
    return Number(portText);
  }
  return defaultListenPort;
}

function isPositiveIntegerText(portText: string): boolean {
  return /^[1-9]\d*$/.test(portText) && Number.isSafeInteger(Number(portText));
}

function readRole(role: string | undefined): "web" | "worker" {
  if (role === "worker") {
    return "worker";
  }
  return "web";
}

function readDatabaseUrl(databaseUrl: string | undefined): string {
  if (databaseUrl === undefined) {
    return defaultDatabaseUrl;
  }
  return databaseUrl;
}
