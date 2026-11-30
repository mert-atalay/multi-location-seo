// Index monitoring with the Google Search Console URL Inspection API.
//
// You need a Google Cloud service account whose email has been added as a user of the
// Search Console property. Set:
//   GSC_PROPERTY                    "sc-domain:example.com" or "https://www.example.com/"
//   GOOGLE_APPLICATION_CREDENTIALS  path to the service account JSON key
// or, instead of the key file, GSC_ACCESS_TOKEN with a ready OAuth token.
//
// Google allows about 2,000 inspections per property per day, so large sites are checked
// in rotation: the URLs checked longest ago go first.

import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** The signed JWT a service account exchanges for an access token. */
export function serviceAccountJwt(account: ServiceAccount, nowSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: account.token_uri ?? "https://oauth2.googleapis.com/token",
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(account.private_key);
  return `${header}.${claims}.${b64url(signature)}`;
}

export async function accessToken(fetcher: Fetch, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  if (env.GSC_ACCESS_TOKEN) return env.GSC_ACCESS_TOKEN;
  const keyFile = env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!keyFile) throw new Error("Set GOOGLE_APPLICATION_CREDENTIALS to a service account key file, or GSC_ACCESS_TOKEN.");
  const account = JSON.parse(readFileSync(keyFile, "utf8")) as ServiceAccount;
  const response = await fetcher(account.token_uri ?? "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${serviceAccountJwt(account, Math.floor(Date.now() / 1000))}`,
  });
  if (!response.ok) throw new Error(`Google refused the service account (${response.status}): ${await response.text()}`);
  return ((await response.json()) as { access_token: string }).access_token;
}

export interface IndexStatus {
  url: string;
  checkedAt: string;
  /** PASS means the URL is on Google. */
  verdict: string;
  /** Google's own wording, for example "Submitted and indexed" or "Crawled - currently not indexed". */
  coverage: string;
  robotsTxt?: string;
  pageFetch?: string;
  lastCrawl?: string;
  googleCanonical?: string;
  userCanonical?: string;
}

interface InspectResponse {
  inspectionResult?: {
    indexStatusResult?: {
      verdict?: string;
      coverageState?: string;
      robotsTxtState?: string;
      pageFetchState?: string;
      lastCrawlTime?: string;
      googleCanonical?: string;
      userCanonical?: string;
    };
  };
}

export async function inspectUrl(fetcher: Fetch, token: string, property: string, url: string, checkedAt: string): Promise<IndexStatus> {
  const response = await fetcher("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ inspectionUrl: url, siteUrl: property }),
  });
  if (!response.ok) throw new Error(`Inspection of ${url} failed (${response.status}): ${await response.text()}`);
  const result = ((await response.json()) as InspectResponse).inspectionResult?.indexStatusResult ?? {};
  return {
    url,
    checkedAt,
    verdict: result.verdict ?? "VERDICT_UNSPECIFIED",
    coverage: result.coverageState ?? "Unknown",
    ...(result.robotsTxtState ? { robotsTxt: result.robotsTxtState } : {}),
    ...(result.pageFetchState ? { pageFetch: result.pageFetchState } : {}),
    ...(result.lastCrawlTime ? { lastCrawl: result.lastCrawlTime } : {}),
    ...(result.googleCanonical ? { googleCanonical: result.googleCanonical } : {}),
    ...(result.userCanonical ? { userCanonical: result.userCanonical } : {}),
  };
}

export type IndexHistory = Record<string, IndexStatus>;

/** URLs never checked first, then the ones checked longest ago. */
export function pickUrls(urls: string[], history: IndexHistory, limit: number): string[] {
  return [...urls]
    .sort((a, b) => (history[a]?.checkedAt ?? "").localeCompare(history[b]?.checkedAt ?? ""))
    .slice(0, limit);
}

export interface IndexChange {
  url: string;
  kind: "dropped" | "indexed" | "canonical-mismatch" | "not-indexed";
  detail: string;
}

/** What is worth a human's attention after a run. */
export function indexChanges(previous: IndexHistory, current: IndexStatus[]): IndexChange[] {
  const changes: IndexChange[] = [];
  for (const now of current) {
    const before = previous[now.url];
    const isIn = now.verdict === "PASS";
    if (before && before.verdict === "PASS" && !isIn) {
      changes.push({ url: now.url, kind: "dropped", detail: `Was indexed on ${before.checkedAt.slice(0, 10)}; now "${now.coverage}".` });
    } else if (before && before.verdict !== "PASS" && isIn) {
      changes.push({ url: now.url, kind: "indexed", detail: `Now indexed (was "${before.coverage}").` });
    } else if (!isIn) {
      changes.push({ url: now.url, kind: "not-indexed", detail: now.coverage });
    }
    if (isIn && now.googleCanonical && now.googleCanonical !== now.url) {
      changes.push({ url: now.url, kind: "canonical-mismatch", detail: `Google chose ${now.googleCanonical} as the canonical.` });
    }
  }
  return changes;
}
