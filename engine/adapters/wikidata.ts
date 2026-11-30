// Looks the brand up on Wikidata, the open database that search engines and assistants
// use to tell one organisation from another with a similar name. No key is needed.

import type { Fetch } from "./searchConsole";

export interface WikidataMatch {
  id: string;
  label: string;
  description: string;
  url: string;
}

export async function findEntities(fetcher: Fetch, name: string, language = "en"): Promise<WikidataMatch[]> {
  const query = new URLSearchParams({ action: "wbsearchentities", search: name, language, format: "json", limit: "5", origin: "*" });
  const response = await fetcher(`https://www.wikidata.org/w/api.php?${query}`, { headers: { "user-agent": "multi-location-seo entity check" } });
  if (!response.ok) throw new Error(`Wikidata search failed (${response.status}).`);
  const data = (await response.json()) as { search?: { id?: string; label?: string; description?: string; concepturi?: string }[] };
  return (data.search ?? [])
    .filter((item) => item.id)
    .map((item) => ({ id: item.id!, label: item.label ?? "", description: item.description ?? "", url: item.concepturi ?? `https://www.wikidata.org/wiki/${item.id}` }));
}
