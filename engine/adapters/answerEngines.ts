// The assistants the AI answer check can ask. Each one is asked with live web search on,
// and returns the answer text with the sources it used.
//
// Request and response shapes were checked against each provider's documentation in
// November 2026. Providers rename models and endpoints often: the model ids are in
// mlseo.config.ts under `answers.models`, so a retired model is a one-line change.
//
// Every question is billed by the provider, for the model's tokens and usually a fee per search.

import type { AnswerEngine, AnswerSource, EngineAnswer } from "../answers";
import type { Location } from "../types";
import type { Fetch } from "./searchConsole";

const isUrl = (value: unknown): value is string => typeof value === "string" && /^https?:\/\//.test(value);

function unique(sources: AnswerSource[]): AnswerSource[] {
  const seen = new Set<string>();
  return sources.filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)));
}

async function post(fetcher: Fetch, label: string, url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  const response = await fetcher(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${label} request failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  return response.json();
}

interface ResponsesOutput {
  output?: {
    type?: string;
    content?: { type?: string; text?: string; annotations?: { type?: string; url?: string; title?: string }[] }[];
    action?: { sources?: { url?: string; title?: string }[] };
    results?: { url?: string; title?: string }[];
  }[];
}

function messageText(data: ResponsesOutput): string {
  return (data.output ?? [])
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === "output_text")
    .map((part) => part.text ?? "")
    .join("\n");
}

/** OpenAI Responses API with the web_search tool: what ChatGPT search draws on. */
export function openAiEngine(fetcher: Fetch, apiKey: string, model: string): AnswerEngine {
  return {
    id: "openai",
    label: `OpenAI web search (${model})`,
    async ask(prompt: string, near: Location): Promise<EngineAnswer> {
      const data = (await post(fetcher, "OpenAI", "https://api.openai.com/v1/responses", { authorization: `Bearer ${apiKey}` }, {
        model,
        input: prompt,
        tools: [{ type: "web_search", user_location: { type: "approximate", country: near.country, city: near.city, region: near.regionName } }],
        // Without this the model may answer from memory and return no sources.
        tool_choice: "required",
        include: ["web_search_call.action.sources"],
      })) as ResponsesOutput;
      const sources: AnswerSource[] = [];
      for (const item of data.output ?? []) {
        for (const part of item.content ?? []) {
          for (const note of part.annotations ?? []) {
            if (note.type === "url_citation" && isUrl(note.url)) sources.push({ url: note.url, ...(note.title ? { title: note.title } : {}) });
          }
        }
        // The pages the search read, which is usually a longer list than the ones it cited.
        for (const source of item.action?.sources ?? []) if (isUrl(source.url)) sources.push({ url: source.url, ...(source.title ? { title: source.title } : {}) });
      }
      return { text: messageText(data), sources: unique(sources) };
    },
  };
}

/** Perplexity Agent API with the web_search tool. */
export function perplexityEngine(fetcher: Fetch, apiKey: string, model: string): AnswerEngine {
  return {
    id: "perplexity",
    label: `Perplexity (${model})`,
    async ask(prompt: string, near: Location): Promise<EngineAnswer> {
      const data = (await post(fetcher, "Perplexity", "https://api.perplexity.ai/v1/agent", { authorization: `Bearer ${apiKey}` }, {
        model,
        input: prompt,
        tools: [{ type: "web_search", user_location: { country: near.country, region: near.regionName, city: near.city, latitude: near.lat, longitude: near.lng } }],
      })) as ResponsesOutput;
      const sources = (data.output ?? [])
        .filter((item) => item.type === "search_results")
        .flatMap((item) => item.results ?? [])
        .filter((result) => isUrl(result.url))
        .map((result) => ({ url: result.url!, ...(result.title ? { title: result.title } : {}) }));
      return { text: messageText(data), sources: unique(sources) };
    },
  };
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] };
  }[];
}

/**
 * Gemini with Grounding with Google Search. The API takes no place for the searcher, so
 * the place has to be in the question, which the default questions already include.
 * Sources come back as redirect addresses with the website's domain as the title.
 */
export function geminiEngine(fetcher: Fetch, apiKey: string, model: string): AnswerEngine {
  return {
    id: "gemini",
    label: `Gemini with Google Search (${model})`,
    async ask(prompt: string): Promise<EngineAnswer> {
      const data = (await post(
        fetcher,
        "Gemini",
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { "x-goog-api-key": apiKey },
        { contents: [{ parts: [{ text: prompt }] }], tools: [{ google_search: {} }] },
      )) as GeminiResponse;
      const candidate = data.candidates?.[0];
      const sources = (candidate?.groundingMetadata?.groundingChunks ?? [])
        .map((chunk) => chunk.web)
        .filter((web): web is { uri: string; title?: string } => isUrl(web?.uri))
        .map((web) => ({ url: web.uri, ...(web.title ? { title: web.title } : {}) }));
      return { text: (candidate?.content?.parts ?? []).map((part) => part.text ?? "").join(""), sources: unique(sources) };
    },
  };
}
