import { activityMonitor } from "../core/activity.js";
import { resolveSecret } from "../core/secrets.js";
import type { ExtractedContent } from "../core/types.js";
import { withTimeout } from "../core/http.js";
import { fetchWithContext, type WebSearchContext } from "../upstream/context.js";
import { readResponseText, ResponseTooLargeError } from "./body.js";

const FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v2/scrape";

type FirecrawlScrapeResponse = {
  success?: boolean;
  data?: { markdown?: string; metadata?: { title?: string; sourceURL?: string; url?: string } };
};

async function getApiKey(context?: WebSearchContext, signal?: AbortSignal): Promise<string | null> {
  return context ? context.secrets.resolve("firecrawlApiKey", signal) : resolveSecret("firecrawlApiKey", signal);
}

/** Rendered-page scrape for JavaScript-heavy or bot-protected pages. Skipped without a Firecrawl API key. */
export async function extractWithFirecrawl(url: string, signal?: AbortSignal, context?: WebSearchContext): Promise<ExtractedContent | null> {
  signal?.throwIfAborted();
  const apiKey = await getApiKey(context, signal);
  signal?.throwIfAborted();
  if (!apiKey) return null;
  const requestSignal = withTimeout(signal, 60_000);
  const activityId = activityMonitor.logStart({ type: "api", query: `firecrawl: ${url}` });
  try {
    const response = await fetchWithContext(FIRECRAWL_SCRAPE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
      signal: requestSignal
    }, context);
    requestSignal.throwIfAborted();
    if (!response.ok) {
      activityMonitor.logComplete(activityId, response.status);
      return null;
    }
    const data = JSON.parse(await readResponseText(response, requestSignal)) as FirecrawlScrapeResponse;
    activityMonitor.logComplete(activityId, response.status);
    const markdown = data.data?.markdown?.trim() ?? "";
    if (!data.success || markdown.length < 100) return null;
    const title = data.data?.metadata?.title?.trim() || new URL(url).hostname;
    return { url, title, content: markdown, error: null, extraction: { transport: "firecrawl", completeness: "unknown", warnings: [], generated: false } };
  } catch (error) {
    activityMonitor.logComplete(activityId, 0);
    signal?.throwIfAborted();
    if (error instanceof ResponseTooLargeError) throw error;
    return null;
  }
}
