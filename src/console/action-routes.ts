import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { acceptWebhookDelivery, type DurableWebhookResult } from "../db/webhook-inbox.ts";
import { readRawBody } from "../github/webhook/raw-body.ts";
import {
  signConfirmProof,
  verifyConfirmProof,
  verifyTriggerToken,
  type TriggerTokenPayload,
} from "../runtime/triggers/token.ts";
import { escapeXml, renderBadgeSvg } from "../runtime/visuals/badges.ts";
import { renderVerdictCardSvg } from "../runtime/visuals/cards.ts";

export type TriggerEnqueue = (payload: TriggerTokenPayload) => Promise<DurableWebhookResult>;

const svgHeaders = {
  "content-type": "image/svg+xml; charset=utf-8",
  "cache-control": "public, max-age=86400",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
};

const htmlHeaders = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

export function createPoolTriggerEnqueue(pool: Pool): TriggerEnqueue {
  return async (payload) => {
    const bodySha256 = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    return acceptWebhookDelivery(pool, {
      deliveryId: `trigger:${payload.nonce}:${payload.action}`,
      event: "signed_trigger",
      bodySha256,
      sourceHost: "github.com",
      payload: {
        kind: "signed_trigger",
        payload,
      },
    });
  };
}

/** Handles public SVG badge/verdict routes and HMAC-signed PR trigger confirmation routes. */
export async function handlePublicActionRoute(options: {
  req: IncomingMessage;
  res: ServerResponse;
  triggerSecret: string | undefined;
  enqueueTrigger: TriggerEnqueue;
}): Promise<boolean> {
  const { req, res, triggerSecret, enqueueTrigger } = options;
  const parsedUrl = new URL(req.url ?? "/", "http://localhost");
  const path = parsedUrl.pathname;

  if (req.method === "GET" && path.startsWith("/assets/badges/") && path.endsWith(".svg")) {
    const slug = decodeURIComponent(path.slice("/assets/badges/".length, -".svg".length));
    const theme = parsedUrl.searchParams.get("theme") === "dark" ? "dark" : "light";
    const svg = renderBadgeSvg(slug, theme);
    if (!svg) return false;
    res.writeHead(200, svgHeaders);
    res.end(svg);
    return true;
  }

  if (req.method === "GET" && path === "/visuals/verdict.svg") {
    const theme = parsedUrl.searchParams.get("theme") === "dark" ? "dark" : "light";
    const tagsRaw = parsedUrl.searchParams.get("tags") ?? "";
    const svg = renderVerdictCardSvg(
      {
        score: Number(parsedUrl.searchParams.get("score") ?? "85"),
        grade: parsedUrl.searchParams.get("grade") ?? "B+",
        verdictLabel: parsedUrl.searchParams.get("verdict") ?? "Review Advised",
        filesCount: Number(parsedUrl.searchParams.get("files") ?? "0"),
        additions: Number(parsedUrl.searchParams.get("add") ?? "0"),
        deletions: Number(parsedUrl.searchParams.get("del") ?? "0"),
        findingsCount: Number(parsedUrl.searchParams.get("findings") ?? "0"),
        riskTags: tagsRaw ? tagsRaw.split(",").filter(Boolean) : [],
      },
      theme,
    );
    res.writeHead(200, svgHeaders);
    res.end(svg);
    return true;
  }

  if (path !== "/actions/trigger") return false;

  if (!triggerSecret) {
    writeHtml(
      res,
      503,
      renderTriggerPage("Unavailable", "Signed PR triggers are not configured on this instance."),
    );
    return true;
  }

  if (req.method === "GET") {
    const token = parsedUrl.searchParams.get("token") ?? "";
    const payload = verifyTriggerToken(token, triggerSecret);
    if (!payload) {
      writeHtml(
        res,
        400,
        renderTriggerPage(
          "Invalid or Expired Link",
          "This Strivon trigger link is invalid or has expired. Comment the slash command directly on the PR.",
        ),
      );
      return true;
    }
    const proof = signConfirmProof(token, triggerSecret);
    const prUrl = `https://github.com/${encodeURIComponent(payload.owner)}/${encodeURIComponent(payload.repository)}/pull/${payload.prNumber}`;
    const actionCmd = payload.action === "review" ? "/review" : `/${payload.action}`;
    writeHtml(
      res,
      200,
      renderConfirmPage({
        token,
        proof,
        repo: `${payload.owner}/${payload.repository}`,
        prNumber: payload.prNumber,
        headSha: payload.headSha.slice(0, 7),
        actionCmd,
        prUrl,
      }),
    );
    return true;
  }

  if (req.method === "POST") {
    const raw = await readRawBody(req, 16_384).catch(() => null);
    if (!raw) {
      writeHtml(
        res,
        400,
        renderTriggerPage("Invalid Request", "Could not read confirmation payload."),
      );
      return true;
    }
    const form = new URLSearchParams(raw.toString("utf8"));
    const token = form.get("token") ?? "";
    const proof = form.get("proof") ?? "";
    const payload = verifyTriggerToken(token, triggerSecret);
    if (!payload || !verifyConfirmProof(token, proof, triggerSecret)) {
      writeHtml(
        res,
        403,
        renderTriggerPage(
          "Verification Failed",
          "Trigger confirmation expired or failed signature checks.",
        ),
      );
      return true;
    }

    const result = await enqueueTrigger(payload);
    const prUrl = `https://github.com/${encodeURIComponent(payload.owner)}/${encodeURIComponent(payload.repository)}/pull/${payload.prNumber}`;
    const title = result === "duplicate" ? "Already Queued" : "Run Queued";
    const msg =
      result === "duplicate"
        ? `This /${payload.action} trigger was already submitted for ${payload.owner}/${payload.repository}#${payload.prNumber}.`
        : `Strivon queued /${payload.action} on ${payload.owner}/${payload.repository}#${payload.prNumber} (${payload.headSha.slice(0, 7)}).`;
    writeHtml(res, result === "duplicate" ? 200 : 202, renderTriggerPage(title, msg, prUrl));
    return true;
  }

  writeHtml(
    res,
    405,
    renderTriggerPage("Method Not Allowed", "Use GET or POST on this trigger route."),
  );
  return true;
}

function writeHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, htmlHeaders);
  res.end(html);
}

function renderConfirmPage(input: {
  token: string;
  proof: string;
  repo: string;
  prNumber: number;
  headSha: string;
  actionCmd: string;
  prUrl: string;
}): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Confirm Strivon Action</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fafafa;color:#18181b;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px}
.card{background:#fff;border:1px solid #e4e4e7;border-radius:12px;max-width:440px;width:100%;padding:24px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#52525b;line-height:1.5;margin:0 0 18px}
code{background:#f4f4f5;padding:2px 6px;border-radius:4px;font-size:13px}
.row{display:flex;gap:10px;align-items:center}
button{background:#18181b;color:#fff;border:0;border-radius:8px;padding:10px 16px;font-size:14px;font-weight:600;cursor:pointer}
a{color:#52525b;font-size:13px;text-decoration:none}</style></head>
<body><main class="card">
<h1>Run <code>${escapeXml(input.actionCmd)}</code>?</h1>
<p>Target: <strong>${escapeXml(input.repo)}#${input.prNumber}</strong> at commit <code>${escapeXml(input.headSha)}</code>.</p>
<form method="POST" action="/actions/trigger" class="row">
<input type="hidden" name="token" value="${escapeXml(input.token)}"/>
<input type="hidden" name="proof" value="${escapeXml(input.proof)}"/>
<button type="submit">Confirm &amp; Run</button>
<a href="${escapeXml(input.prUrl)}">Back to PR</a>
</form></main></body></html>`;
}

function renderTriggerPage(title: string, message: string, backUrl?: string): string {
  const backLink = backUrl
    ? `<p style="margin-top:16px"><a href="${escapeXml(backUrl)}" style="color:#d5683e;font-weight:600;text-decoration:none">Return to Pull Request →</a></p>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeXml(title)}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fafafa;color:#18181b;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px}
.card{background:#fff;border:1px solid #e4e4e7;border-radius:12px;max-width:440px;width:100%;padding:24px}
h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#52525b;line-height:1.5;margin:0}</style></head>
<body><main class="card"><h1>${escapeXml(title)}</h1><p>${escapeXml(message)}</p>${backLink}</main></body></html>`;
}
