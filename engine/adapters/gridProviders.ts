// Where the rank grid gets its search results. Pick one in mlseo.config.ts under `grid.provider`.
//
//   "places"      Google Places API (New), Text Search. Uses the same GOOGLE_MAPS_API_KEY as
//                 the listing check. It is Google's own data, ranked by the Places API. That
//                 order is close to what Google Maps shows, but it is not guaranteed to match.
//   "dataforseo"  DataForSEO's Google Maps results. Closer to what a person sees in Maps.
//                 Needs DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD.
//
// Both bill per request. A 5 by 5 grid is 25 requests per search phrase per location.

import type { Point } from "../geo";
import type { GridProvider, RankedPlace } from "../grid";
import type { Fetch } from "./searchConsole";

export function placesProvider(fetcher: Fetch, apiKey: string, language: string, spacingKm: number): GridProvider {
  // Bias results towards a circle about half a grid step wide, so neighbouring points differ.
  const radius = Math.min(50_000, Math.max(500, Math.round(spacingKm * 500)));
  return {
    id: "places",
    label: "Google Places API, Text Search",
    depth: 20,
    async search(keyword: string, point: Point): Promise<RankedPlace[]> {
      const response = await fetcher("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: { "content-type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "places.id,places.displayName" },
        body: JSON.stringify({
          textQuery: keyword,
          languageCode: language,
          pageSize: 20,
          locationBias: { circle: { center: { latitude: point.lat, longitude: point.lng }, radius } },
        }),
      });
      if (!response.ok) throw new Error(`Places search failed (${response.status}): ${await response.text()}`);
      const data = (await response.json()) as { places?: { id?: string; displayName?: { text?: string } }[] };
      return (data.places ?? []).map((place) => ({ name: place.displayName?.text ?? "", ...(place.id ? { placeId: place.id } : {}) }));
    },
  };
}

interface DataForSeoResponse {
  tasks?: {
    status_code?: number;
    status_message?: string;
    result?: { items?: { type?: string; rank_absolute?: number; title?: string; place_id?: string }[] }[];
  }[];
}

export function dataForSeoProvider(fetcher: Fetch, login: string, password: string, language: string): GridProvider {
  const authorization = `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}`;
  return {
    id: "dataforseo",
    label: "Google Maps results through DataForSEO",
    depth: 20,
    async search(keyword: string, point: Point): Promise<RankedPlace[]> {
      const response = await fetcher("https://api.dataforseo.com/v3/serp/google/maps/live/advanced", {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        // "15z" is the map zoom: roughly a neighbourhood.
        body: JSON.stringify([{ keyword, language_code: language, depth: 20, location_coordinate: `${point.lat.toFixed(6)},${point.lng.toFixed(6)},15z` }]),
      });
      if (!response.ok) throw new Error(`DataForSEO request failed (${response.status}): ${await response.text()}`);
      const task = ((await response.json()) as DataForSeoResponse).tasks?.[0];
      if (!task || task.status_code !== 20000) throw new Error(`DataForSEO refused the task: ${task?.status_message ?? "no task returned"}`);
      return (task.result?.[0]?.items ?? [])
        .filter((item) => item.type === "maps_search")
        .sort((a, b) => (a.rank_absolute ?? 0) - (b.rank_absolute ?? 0))
        .map((item) => ({ name: item.title ?? "", ...(item.place_id ? { placeId: item.place_id } : {}) }));
    },
  };
}
