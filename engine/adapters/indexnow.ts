// IndexNow tells Bing, Yandex, Naver, Seznam and Yep that URLs changed. Google does not
// take part. Set INDEXNOW_KEY to a key of your choice (8 to 128 letters, digits or hyphens);
// the build writes the matching key file to the site root.

import type { Fetch } from "./searchConsole";

export const KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/;

export interface IndexNowResult {
  submitted: number;
  batches: number;
}

export async function submitIndexNow(fetcher: Fetch, baseUrl: string, key: string, urls: string[]): Promise<IndexNowResult> {
  if (!KEY_PATTERN.test(key)) throw new Error("INDEXNOW_KEY must be 8 to 128 characters: letters, digits and hyphens.");
  const host = new URL(baseUrl).host;
  let batches = 0;
  // The protocol accepts up to 10,000 URLs per request.
  for (let i = 0; i < urls.length; i += 10_000) {
    const response = await fetcher("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key, keyLocation: `${baseUrl}/${key}.txt`, urlList: urls.slice(i, i + 10_000) }),
    });
    if (!response.ok) throw new Error(`IndexNow refused the submission (${response.status}): ${await response.text()}`);
    batches++;
  }
  return { submitted: urls.length, batches };
}

/** URLs whose last-modified date differs from the last submission, plus new ones. */
export function changedUrls(entries: { loc: string; lastmod: string }[], lastSubmitted: Record<string, string>): string[] {
  return entries.filter((e) => lastSubmitted[e.loc] !== e.lastmod).map((e) => e.loc);
}
