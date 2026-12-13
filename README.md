# srch

Typed retrieval workflows for agents, without tool sprawl.

The CLI binary is `search`. The SDK is `srch`.

<p align="center">
  <img src="demo.gif" alt="srch demo" width="800">
</p>

---

## Why srch

Most agent tools treat search as a grab bag: one tool per provider, no shared types, no fallback logic, no structure. The agent has to pick the right tool, parse ad hoc output, and handle failures itself.

`srch` flips this. Search is a **typed domain** with a stable vocabulary. The agent says _what_ it wants (web results, code context, a page, flight fares) and the SDK handles _how_ (source selection, fallback chains, retries, evidence aggregation).

One interface. Many backends. Typed results. No tool sprawl.

> Install `srch` in your project before importing it — see [Quick start](#as-a-typescript-sdk). Then:

```ts
import { createClient, type RunResult, type WebEvidencePayload } from "srch";

const client = createClient();

// result: RunResult<WebEvidencePayload>  -- inferred from { domain: "web" }
const result = await client.run({ domain: "web", query: "bun sqlite" });

if (result.kind === "success") {
  // result:   RunSuccess<WebEvidencePayload>
  // evidence: NonEmptyArray<Evidence<WebEvidencePayload>>
  // payload:  WebEvidencePayload  -- no cast needed
  const hit = result.evidence[0].payload;
  hit.title;   // string
  hit.url;     // string
  hit.snippet; // string
  hit.content; // { kind: "inline"; text: string } | { kind: "none" }
}

if (result.kind === "empty") {
  // result:      RunEmpty
  // suggestions: NonEmptyArray<string>  -- always present
  console.log(result.suggestions);
}
```

---

## Quick start

### As a TypeScript SDK

Install the SDK in the project before importing it. `srch` lives on GitHub, so install it from there — the package builds itself on install:

```bash
bun add github:adityavkk/srch
```

Working from a local checkout instead? Point `file:` at your clone (any path, no global location assumed):

```bash
git clone https://github.com/adityavkk/srch.git
bun add srch@file:./srch   # adjust ./srch to wherever you cloned it
```

Verify the install resolves from this project — run from the same directory and expect `function`:

```bash
bun - <<'TS'
import { createClient } from "srch";
console.log(typeof createClient); // function
TS
```

Do not install the unrelated registry package named `srch`. A successful import
alone does not verify this SDK; it must export `createClient`. Bun can resolve a
cached package even when Node cannot resolve it from the same directory. To test
a local checkout without package resolution, build it and import `./dist/sdk.js`
from its root directory.

Then use the SDK from Bun/TypeScript:

```bash
bun - <<'TS'
import { createClient } from "srch";
const c = createClient();
const r = await c.run({ domain: "web", query: "bun sqlite", numResults: 3 });
console.log(JSON.stringify(r, null, 2));
TS
```

Bun runs TypeScript directly. No `bunx`, `tsx`, flags, or bash parsing.

#### Debugging web search

Web search returns `success` when it has results, `empty` when a provider
completed successfully with no results, and `error` with code `web_unavailable`
when no provider completed successfully. Check `summary.attempts` for each
provider's transport, status, and failure reason. A failed fallback can appear
alongside a successful empty response, so inspect the attempts before treating
an empty response as proof that nothing exists.

The CLI exits with status 1 on a search failure. With `--json`, it writes the
error to stderr, including `error.code` and `error.summary.attempts`. Successful
responses go to stdout, including `data.kind` and `data.summary`. Start with a
single provider to isolate the failing connection:

```bash
search web "TypeScript official documentation" --provider exa --json
```

If the CLI cannot save web search history, it prints a warning to stderr and
still returns the search results.

To test the SDK from this checkout using Node:

```bash
bun run build
node --input-type=module <<'JS'
import { createClient, loadConfig } from './dist/sdk.js';
const client = createClient({ config: (await loadConfig()) ?? undefined });
const result = await client.run({
  domain: 'web', provider: 'exa', query: 'TypeScript official documentation'
});
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.kind === 'error' ? 1 : 0;
JS
```

The CLI loads `srch.config.*` automatically. The SDK accepts that configuration
explicitly through `loadConfig()` as shown above. Built-in web sources also use
the HTTP client and secret resolver supplied to `createClient({ http, secrets })`.

Compare the runtimes and proxy settings when only one entry point works. A CLI
wrapper may select Node and enable `NODE_USE_ENV_PROXY`, while a direct Bun or
Node SDK call does not execute that wrapper. Use the configured proxy for your
environment; changing search terms or enabling `--hq` does not repair a failed
connection. With `auto` or `exa` selected, `--hq` selects the paid Exa API and
needs an Exa API key. With `gemini`, it selects the Gemini API. It is unsupported
with Brave or Perplexity, including when either is the saved default.

#### Search options and provider selection

The CLI uses the saved provider when `--provider` is omitted. An explicit flag
overrides that setting. Invalid provider names fail before a request is sent.
The SDK validates the same provider names and request options.

```bash
search config set provider brave
search web "TypeScript narrowing" --limit 5 --recent week --domain typescriptlang.org
search web "TypeScript narrowing" --provider exa --hq --recent week --timeout-ms 10000
```

The SDK equivalents are `numResults`, `recencyFilter`, `domainFilter`, and
`timeoutMs`. Domains must be hostnames, such as `example.com`. A leading `-`
excludes a domain. Matching includes subdomains but never unrelated hosts such
as `example.com.attacker.test`. The CLI accepts repeated `--domain` flags; use
`--domain=-example.com` for an exclusion.

| Transport | Domain and date filters | Full content |
| --- | --- | --- |
| Exa MCP | Unsupported | Supported |
| Exa paid API | Supported | Supported |
| Brave | Supported | Unsupported |
| Gemini browser/API | Unsupported | Unsupported |
| Perplexity | Supported; included and excluded domains cannot be mixed | Unsupported |

An explicit unsupported option returns `unsupported_option`. Automatic search
skips incompatible transports and records why. A filter never silently
disappears during fallback. Automatic search does not switch to paid Exa to
satisfy a filter; select `--provider exa --hq` explicitly for that transport.
The existing automatic fallback order can use other configured API providers.

Web searches have a 30-second total deadline. `timeoutMs` or `--timeout-ms`
sets a limit from 1 to 300000 milliseconds. Caller cancellation and deadlines
also stop credential and browser keychain commands. The SDK returns `timeout`
or `aborted`, and the CLI exits with status 1. Direct `client.search()` calls
accept a caller `signal`; the total deadline belongs to `client.run()`.

Provider answers are available as `payload.answer` alongside their source
URLs. The CLI uses that field instead of interpreting raw provider data.
An answer without source URLs is a failed retrieval, not an empty search or
cited evidence. Direct source callers can catch `WebAnswerWithoutSourcesError`
and inspect its `answer`; run diagnostics omit the generated text.

#### Connection diagnostics

```bash
search doctor web --timeout-ms 5000 --json
```

This runs one free Exa MCP search and reports the SDK path, runtime, proxy
variable presence, and connection stage. It distinguishes DNS, connection,
permission, TLS, HTTP, response, and timeout failures without printing keys or
raw upstream errors. It does not test paid providers or browser authentication.

Credential statuses describe evidence. `configured` means a value is present
in the environment or local configuration. `reference` means a saved secret
reference exists but was not opened. `unchecked` means external secret stores
were not consulted. These statuses do not prove that a key works.

Normal SDK status lists registered sources as `untested`; it does not make
network requests or claim they are healthy. `doctorWeb()` exposes the same
diagnostic report to SDK callers. A failed CLI probe exits with status 1 and
places its report in `error.diagnostics`. `--out` saves either outcome.

#### Evaluation and tests

```bash
npm test
npm run eval:web -- --out /tmp/web-eval.json
```

`npm test` builds once before running tests. CLI integration tests use the built
executable, temporary state, blocked network access, and subprocess deadlines.
They do not inherit API keys or consult the user's secret stores. Document and
social dependencies load only when used.

The evaluation command defaults to deterministic synthetic responses. It
checks scoring behavior and does not measure live provider quality or speed.
To collect live results, opt in explicitly:

```bash
npm run eval:web -- --live --provider exa --timeout-ms 10000 --out /tmp/web-live.json
```

The report includes matching expected sources among the first five results,
excerpt coverage, domain compliance, failed and empty queries, fallback rate,
and p50/p95 elapsed time. Matching expected sources is a measurable proxy for
relevance, not a human judgment. Every query retains its returned URLs for
review. A provider that cannot support a case's filter records an error.

Costs are unknown unless supplied with `--costs <json-path>`, using a JSON
object of case IDs to total request costs in USD. Failed requests count toward
cost, and incomplete cost data never becomes a zero-cost claim. Live runs with
`--hq` or other API providers may consume credits.

Set `SRCH_STATE_DIR` to relocate CLI configuration and history. It defaults to
`~/.search` and does not change the user's home directory.

#### Fetch extraction

Fetch document text is canonically `payload.content`, a string. Use `documentText` as the supported accessor. It defensively falls back to a top-level `text` string for hand-built or foreign payloads, but `text` is not a historical fetch shape. It does not read web payloads' nested `content.text`.

```ts
import { createClient, documentText } from "srch";

const c = createClient();
const r = await c.run({ domain: "fetch", query: url });
const text = r.kind === "success" ? documentText(r.evidence[0].payload) : "";
```

PDF retrieval returns the extracted text and does not write to Downloads.
`payload.extraction` records the actual transport, completeness, warnings,
whether a model generated the text, and PDF page counts. Read the warnings
before treating partial content as a complete document. PDF extraction stops
at 100 pages and reports that limit. HTTP document bodies are capped at 10 MiB,
including streamed responses without a Content-Length header.

The default client retains GitHub cloning and `gh` authentication. Clients
with injected HTTP or secrets use the GitHub HTTP API through those
dependencies. An injected resolver can supply `githubToken` for private repos.

> Note: `srch` is not on npm yet, so `npm install srch` / `bun add srch` (no source prefix) will resolve to an unrelated package. Install from GitHub (`github:adityavkk/srch`) or a local `file:` path as shown above until it is published.

### User journey 1: conference travel brief

A manager asks:

> Can I send someone from SFO to AWS re:Invent 2026? Verify the official dates, find a reasonable flight, and give me a go/no-go recommendation.

This is awkward with CLI or MCP tool sprawl because each step returns a separate blob and the agent has to copy state between calls.

| CLI / MCP shape | SDK shape |
|---|---|
| `search web ... --json` -> parse URL -> `search fetch ...` -> `search flights ...` -> separate ranking script | one typed program: discover -> fetch -> price -> score -> recommend |
| provider schemas leak into prompts | payload types stay in TypeScript |
| errors are string handling | `RunResult` forces success/empty/error handling |

Install the optional flight backend once:

```bash
search install flights
```

Then run the journey:

```bash
bun - <<'TS'
import { createClient, coreModule, defineConfig, flightsModule, type RunResult } from "srch";

const c = createClient({ config: defineConfig({ modules: [coreModule, flightsModule] }) });

const trip = {
  event: "AWS re:Invent 2026",
  origin: "SFO",
  destination: "LAS",
  depart: "2026-11-29",
  return: "2026-12-04"
};

function evidence<T>(result: RunResult<T>, label: string) {
  if (result.kind === "success") return result.evidence;
  const detail = result.kind === "error" ? result.error.message : result.suggestions[0];
  throw new Error(`${label}: ${detail}`);
}

function bestOfficial<T extends { url: string }>(items: Array<{ payload: T }>, pattern: RegExp) {
  return items.find(e => pattern.test(e.payload.url)) ?? items[0];
}

function fareScore(e: { payload: { offer: { price: number; outbound: { stopovers: number }; booking_url: string }; summary: string } }) {
  return {
    price: e.payload.offer.price,
    summary: e.payload.summary,
    bookingUrl: e.payload.offer.booking_url,
    score: e.payload.offer.price + e.payload.offer.outbound.stopovers * 150
  };
}

const eventHits = evidence(await c.run({
  domain: "web",
  query: `${trip.event} official dates venue airport`,
  numResults: 5
}), "event search");

const official = bestOfficial(eventHits, /aws|amazon|reinvent/i);

const [eventPage, flightSearch] = await Promise.all([
  c.run({ domain: "fetch", query: official.payload.url }),
  c.run({
    domain: "flights",
    query: `${trip.origin} ${trip.destination} ${trip.depart}`,
    options: { returnDate: trip.return, adults: 1, cabinClass: "M", maxStopovers: 1, sort: "price", limit: 5 }
  })
]);

const page = evidence(eventPage, "event page")[0].payload;
const fares = evidence(flightSearch, "flight search").map(fareScore).sort((a, b) => a.score - b.score);
const best = fares[0];

console.log(JSON.stringify({
  ask: `Can I attend ${trip.event} from ${trip.origin}?`,
  verifiedEvent: { title: page.title, source: page.url, excerpt: page.content.slice(0, 220) },
  flightShortlist: fares.slice(0, 3),
  recommendation: `Go: official event found, route priced, best option is ${best.summary}.`
}, null, 2));
TS
```

Result, trimmed:

```json
{
  "ask": "Can I attend AWS re:Invent 2026 from SFO?",
  "verifiedEvent": {
    "title": "AWS re:Invent 2026  | Nov 30-Dec 4, 2026",
    "source": "https://aws.amazon.com/reinvent/",
    "excerpt": "Save the date\n\nNovember 30 - December 4, 2026 | Las Vegas, NV..."
  },
  "flightShortlist": [
    { "price": 499, "summary": "USD 499.00 | AI | SFO -> LAS | economy | 9h00m | 0 stop(s)", "score": 499 },
    { "price": 650, "summary": "USD 650.00 | UA | SFO -> LAS | economy | 10h30m | 0 stop(s)", "score": 650 }
  ],
  "recommendation": "Go: official event found, route priced, best option is USD 499.00 | AI | SFO -> LAS | economy | 9h00m | 0 stop(s)."
}
```

### User journey 2: CVE triage brief

An engineering lead asks:

> A CVE dropped for lodash. Are we affected, where is it used, and should we patch today?

This is where SDK composition beats a tool list: the advisory text determines what the repo scan should look for, and the repo findings determine the decision.

| CLI / MCP shape | SDK shape |
|---|---|
| web tool -> fetch tool -> grep tool -> hand-merge evidence in prompt | advisory -> derived searches -> local scan -> decision object |
| easy to lose provenance | advisory URL and file hits stay attached |
| hard to branch | normal `if` statements decide patch/no-op/escalate |

```bash
bun - <<'TS'
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createClient, type RunResult } from "srch";

const c = createClient();
const dep = { name: "lodash", current: "4.17.20", root: "." };

function evidence<T>(result: RunResult<T>, label: string) {
  if (result.kind === "success") return result.evidence;
  const detail = result.kind === "error" ? result.error.message : result.suggestions[0];
  throw new Error(`${label}: ${detail}`);
}

async function projectFiles(dir: string): Promise<Array<{ path: string; text: string }>> {
  const ignored = new Set([".git", "node_modules", "dist", ".tmp"]);
  const out: Array<{ path: string; text: string }> = [];

  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && !ignored.has(entry.name)) out.push(...await projectFiles(path));
    if (entry.isFile() && /(?:package.*\.json|lock|\.[cm]?[jt]sx?)$/.test(entry.name)) {
      const text = await readFile(path, "utf8").catch(() => "");
      if (text.includes(dep.name)) out.push({ path, text });
    }
  }
  return out;
}

function summarizeUsage(files: Array<{ path: string; text: string }>) {
  return files.map(f => ({
    file: f.path,
    currentVersionFound: f.text.includes(dep.current),
    importCount: (f.text.match(new RegExp(dep.name, "g")) ?? []).length
  }));
}

const advisoryHits = evidence(await c.run({
  domain: "web",
  query: `${dep.name} CVE advisory affected versions fixed version`,
  numResults: 5
}), "advisory search");

const advisoryUrl = advisoryHits.find(e => /github\.com\/advisories|nvd\.nist|snyk|osv/i.test(e.payload.url))?.payload.url
  ?? advisoryHits[0].payload.url;

const [advisory, files] = await Promise.all([
  c.run({ domain: "fetch", query: advisoryUrl }),
  projectFiles(dep.root)
]);

const page = evidence(advisory, "advisory page")[0].payload;
const usage = summarizeUsage(files);
const affected = usage.some(u => u.currentVersionFound) || page.content.includes(dep.current);

console.log(JSON.stringify({
  package: dep.name,
  installedVersion: dep.current,
  advisory: { title: page.title, url: page.url },
  repoEvidence: usage.slice(0, 10),
  decision: affected ? "patch today" : "no affected version found",
  nextSteps: affected ? ["bump dependency", "regenerate lockfile", "run tests", "ship patch"] : ["record advisory as not affected"]
}, null, 2));
TS
```

Result shape:

```json
{
  "package": "lodash",
  "installedVersion": "4.17.20",
  "advisory": { "title": "Security advisory", "url": "https://github.com/advisories/..." },
  "repoEvidence": [
    { "file": "package-lock.json", "currentVersionFound": true, "importCount": 3 },
    { "file": "src/reporting.ts", "currentVersionFound": false, "importCount": 1 }
  ],
  "decision": "patch today",
  "nextSteps": ["bump dependency", "regenerate lockfile", "run tests", "ship patch"]
}
```

Longer scripts can live in `.tmp/search.ts` and run with `bun .tmp/search.ts`.

```ts
import { createClient } from "srch";

const client = createClient();

// web: RunResult<WebEvidencePayload>
const web = await client.run({ domain: "web", query: "react server components" });
if (web.kind === "success") {
  const hit = web.evidence[0].payload;
  hit.title;   // string
  hit.url;     // string
  hit.snippet; // string
  hit.content; // { kind: "inline"; text: string } | { kind: "none" }
}

// code: RunResult<CodeTextEvidencePayload>
const code = await client.run({ domain: "code", query: "drizzle orm migrations" });
if (code.kind === "success") {
  const hit = code.evidence[0].payload;
  hit.kind;  // "text"
  hit.title; // string
  hit.text;  // string -- full extracted text
}

// fetch: RunResult<FetchEvidencePayload>
const page = await client.run({ domain: "fetch", query: "https://bun.sh/docs/runtime/sqlite" });
if (page.kind === "success") {
  const hit = page.evidence[0].payload;
  hit.kind;    // "document"
  hit.url;     // string
  hit.title;   // string
  hit.content; // string -- extracted readable text
}

// social: RunResult<BirdEvidencePayload>
const social = await client.run({ domain: "social", query: "bun 1.2 release" });
if (social.kind === "success") {
  const hit = social.evidence[0].payload;
  hit.kind;   // "tweet"
  hit.author; // string
  hit.text;   // string
  hit.url;    // string
}
```

Every `client.run()` call returns a `RunResult<T>` typed to the domain. No casts. No `as`. The payload type flows from the domain string.

### As a CLI

```bash
git clone https://github.com/adityavkk/srch.git && cd srch
npm install && npm run build
ln -s $(pwd)/dist/cli.js ~/bin/search
```

```bash
search web "react server components"
search code "drizzle orm migrations"
search fetch https://bun.sh/docs/runtime/sqlite
search social "bun 1.2 release"
search flights JFK HNL 2026-04-20 --cabin C --sort price --json
```

The `search` CLI is a thin frontend over the `srch` SDK. Same domains, same strategies, same output.

---

## Domains

Retrieval is organized into **domains**: stable, typed retrieval spaces. Each domain has sources, a default strategy, and domain-specific evidence payloads.

| Domain | What it does | Backends |
|--------|-------------|----------|
| `web` | General web search | Exa, Brave, Perplexity, Gemini |
| `code` | Code/library/API context | Exa Context, Context7, DeepWiki |
| `docs` | Local indexed docs | QMD (BM25 + vector + reranking) |
| `fetch` | Readable page extraction | Readability, Jina, Firecrawl, Gemini URL |
| `social` | Social/Twitter search | Bird (cookie auth) |
| `flights` | Flight fares (optional) | Fli (Google Flights) |
| `rewards-flights` | Award availability (optional) | Seats.aero |

### Web

Automatic fallback chain: Exa, then Google Search grounding with your signed-in Pi Antigravity account, then Brave, Gemini, and Perplexity. Providers without credentials are skipped.

```ts
// result: RunResult<WebEvidencePayload>
const result = await client.run({ domain: "web", query: "bun sqlite wasm" });

if (result.kind === "success") {
  // result:   RunSuccess<WebEvidencePayload>
  // evidence: NonEmptyArray<Evidence<WebEvidencePayload>>
  for (const e of result.evidence) {
    e.payload.kind;    // "search-result"  (literal type)
    e.payload.title;   // string
    e.payload.url;     // string
    e.payload.snippet; // string
    e.payload.content; // { kind: "inline"; text: string } | { kind: "none" }
    e.source;          // string  -- which backend produced this
    e.provenance;      // Provenance  -- web | api | local | clone
  }
}

// pin a provider, or set the automatic order for one request
await client.run({ domain: "web", query: "bun sqlite", provider: "brave" });
await client.run({ domain: "web", query: "bun sqlite", providers: ["google", "exa"] });
```

```bash
search web "bun sqlite wasm"
search web "react compiler" --provider brave --json
search config set web-providers google,exa   # persistent automatic order
```

#### Grounded research

Ask a question and get a Google-grounded brief with claim-level citations, resolved sources, executed queries, and the status of requested URLs. It uses the Antigravity account signed in to Pi. Without it, the result is labeled `retrieval-only` with the reason and recovery step, and contains fetched pages and plain web results instead of a generated answer.

```ts
const result = await client.run({ domain: "web", strategy: "web/research", query: "What are the URL context limits?", urls: ["https://ai.google.dev/gemini-api/docs/url-context"] });
if (result.kind === "success" && result.research.kind === "grounded") {
  result.research.answer.text;      // Findings, Gaps, Next checks
  result.research.answer.supports;  // claims with verified offsets and source IDs
}
```

```bash
search web "what changed in the node test runner" --research
search web "limits on this page" --research --url https://ai.google.dev/gemini-api/docs/url-context --json
```

See [docs/grounded-research.md](docs/grounded-research.md) for credentials, failure handling, and the provider-order evaluation.

### Code

Library docs, public repos, local codebases.

```ts
// result: RunResult<CodeTextEvidencePayload>
const result = await client.run({ domain: "code", query: "react suspense cache" });

if (result.kind === "success") {
  const hit = result.evidence[0].payload;
  hit.kind;  // "text"  (literal type)
  hit.title; // string
  hit.text;  // string -- full extracted text
  hit.native; // unknown -- raw provider response
}
```

```bash
search code "react suspense cache"
search code repo facebook/react "useEffect cleanup"    # deep repo search
search code repo . "auth middleware"                    # local codebase
```

### Fetch

Turn any URL into clean, readable content.

```ts
// result: RunResult<FetchEvidencePayload>
const result = await client.run({ domain: "fetch", query: "https://clig.dev" });

if (result.kind === "success") {
  const hit = result.evidence[0].payload;
  hit.kind;    // "document"  (literal type)
  hit.url;     // string
  hit.title;   // string
  hit.content; // string -- extracted readable text
}
```

```bash
search fetch https://clig.dev
search fetch https://github.com/tobi/qmd --json
search fetch https://arxiv.org/pdf/1706.03762.pdf
```

### Flights (optional)

Powered by the Python `fli` SDK. Evidence payload: `FliEvidencePayload`.

```bash
search install flights
```

```ts
import { createClient, defineConfig, flightsModule } from "srch";

const client = createClient({ config: defineConfig({ modules: [flightsModule] }) });

// result: RunResult<FliEvidencePayload>
const result = await client.run({
  domain: "flights",
  query: "JFK HNL 2026-04-20",
  options: { adults: 4, cabinClass: "C", maxStopovers: 0, sort: "price" }
});

if (result.kind === "success") {
  // result:   RunSuccess<FliEvidencePayload>
  // evidence: NonEmptyArray<Evidence<FliEvidencePayload>>
  for (const e of result.evidence) {
    e.payload.kind;                   // "flight-offer"  (literal type)
    e.payload.offer.price;            // number
    e.payload.offer.currency;         // string
    e.payload.offer.outbound.segments; // FlightSegment[]
    e.payload.summary;                // string -- human-readable one-liner
  }
}
```

```bash
search flights JFK HNL 2026-04-20 --cabin C --adults 4 --sort price --json
```

Flight subprocesses have a 120-second default deadline and an 8 MiB output
limit. SDK callers can set `options.timeoutMs` from 1 to 600000 milliseconds
and pass `signal` on the request. Cancellation terminates the subprocess.

---

## How it works

Domains expose types and functions. You write code over those types and functions. The SDK makes the types flow.

```
client.run({ domain: "web", query })
       |                        |
       v                        v
  domain: "web"           RunResult<WebEvidencePayload>
       |                        |
       v                        v
  strategy selects          evidence[0].payload.title  -- string
  sources, runs them        evidence[0].payload.url    -- string
       |                   evidence[0].payload.snippet -- string
       v
  Evidence<WebEvidencePayload>[]
```

The domain string is a type-level discriminant. When you write `{ domain: "web" }`, TypeScript infers the request shape, the evidence payload type, and the result type. No imports of payload types needed. No casts.

This is the core design: **domains are typed retrieval interfaces, not string labels**.

| You write | TypeScript infers |
|-----------|------------------|
| `{ domain: "web" }` | `RunResult<WebEvidencePayload>` |
| `{ domain: "code" }` | `RunResult<CodeTextEvidencePayload>` |
| `{ domain: "docs" }` | `RunResult<DocsEvidencePayload>` |
| `{ domain: "fetch" }` | `RunResult<FetchEvidencePayload>` |
| `{ domain: "social" }` | `RunResult<BirdEvidencePayload>` |
| `{ domain: "flights" }` | `RunResult<FliEvidencePayload>` |
| `{ domain: "rewards-flights" }` | `RunResult<SeatsAeroEvidencePayload>` |

**Sources** are retrieval adapters. Each source does one thing: call a provider and return typed evidence.

**Strategies** are retrieval programs over sources. The default web strategy is a fallback chain. You can write your own.

**Domains** bind sources and strategies into a stable retrieval space with typed evidence payloads.

**Evidence** is a grounded result pointer. Every piece of evidence carries a source name, provenance, and a domain-specific typed payload. No hallucinated citations.

Evidence payloads per domain:

| Domain | Payload type | Key fields |
|--------|-------------|------------|
| `web` | `WebEvidencePayload` | `title`, `url`, `snippet`, `content` |
| `code` | `CodeTextEvidencePayload` | `title`, `text`, `native` |
| `docs` | `DocsEvidencePayload` | `title`, `content`, `collection` |
| `fetch` | `FetchEvidencePayload` | `url`, `title`, `content` |
| `social` | `BirdEvidencePayload` | `text`, `author`, `metrics` |
| `flights` | `FliEvidencePayload` | `offer.price`, `offer.outbound`, `summary` |
| `rewards-flights` | `SeatsAeroEvidencePayload` | `route`, `source`, `availability` |

**RunResult** is a discriminated union. Your code always knows if retrieval succeeded, returned empty, or failed:

```ts
type RunResult<T> = RunSuccess<T> | RunEmpty | RunError;

// RunSuccess.evidence is NonEmptyArray<Evidence<T>> -- always at least one
// RunEmpty.suggestions is NonEmptyArray<string> -- always actionable
// RunError.suggestions is NonEmptyArray<string> -- always actionable
```

`client.run()` returns a typed error when a strategy throws or returns an
invalid result. Code retrieval with no evidence and failed providers returns
an error with the attempted sources; a completed search with no matches
returns `empty`. Explicit configuration is checked at client creation, and a
run cannot invoke a strategy from another domain.

Cancellation stops waiting even when a custom adapter ignores its signal.
Such adapters must implement cancellation to stop their underlying work.
Built-in HTTP sources and the flight subprocess receive the signal.
`client.search()` rejects failures directly, so callers should catch them.

---

## Extend it

### Custom source

```ts
import { defineSource } from "srch";

const mySource = defineSource({
  name: "my-api",
  domain: "web",
  capabilities: ["search"],
  transports: ["api"],
  async search(req) {
    const res = await fetch(`https://my-api.com/search?q=${req.query}`);
    const data = await res.json();
    return data.results.map(r => ({
      source: "my-api",
      provenance: { kind: "api", url: r.url },
      summary: r.snippet,
      payload: r
    }));
  }
});
```

### Custom strategy

```ts
import { defineStrategy } from "srch";

const myStrategy = defineStrategy({
  name: "web/parallel",
  domain: "web",
  async execute(req, ctx) {
    const [exa, brave] = await Promise.all([
      ctx.search("exa", req),
      ctx.search("brave", req)
    ]);
    return { kind: "success", evidence: [...exa, ...brave], /* ... */ };
  }
});
```

### Custom module

```ts
import { defineModule } from "srch";

const myModule = defineModule({
  name: "my-module",
  sources: [mySource],
  strategies: [myStrategy],
  domains: [{ name: "web", defaultStrategy: "web/parallel" }]
});
```

### Config is code

```ts
// srch.config.ts
import { defineConfig, coreModule, flightsModule } from "srch";

export default defineConfig({
  modules: [coreModule, flightsModule, myModule],
  defaults: { domain: "web" }
});
```

No YAML. No manifest language. Your config is a TypeScript file with full type checking and autocomplete.

---

## Agent hooks

`srch` injects ambient context at session start for supported agent runtimes. This gives the agent awareness of available retrieval domains without tool enumeration.

```bash
search hooks install       # auto-detects Claude Code, Codex, pi
search hooks status --json
search hooks uninstall
```

Supported runtimes:
- **Claude Code** -- patches `~/.claude/settings.json`
- **Codex** -- patches `~/.codex/hooks.json`
- **pi** -- installs extension at `~/.pi/agent/extensions/srch.ts`

You can also emit the context directly:

```bash
search ambient-context
```

---

## Output

Human-readable text by default. Stable JSON envelope with `--json`.

```bash
search web "react compiler"                          # human text
search web "react compiler" --json                   # JSON envelope
search web "react compiler" --json --out results.json # save to file
search web --json "react compiler"                   # flags may precede the query
```

```json
{
  "ok": true,
  "command": ["web"],
  "data": {
    "kind": "success",
    "evidence": [{ "source": "exa", "payload": { "title": "...", "url": "..." } }],
    "summary": "...",
    "totalEvidence": 5,
    "sourceBreakdown": { "exa": 5 }
  }
}
```

Empty results are explicit, not silent:

```json
{
  "ok": true,
  "data": {
    "kind": "empty",
    "summary": "No results found",
    "suggestions": ["Try broadening your query", "Try a different domain"]
  }
}
```

---

## CLI reference

```
search web <query>                     web search
search code <query>                    code/library context
search code repo <target> <query>      deep repo search
search docs <query>                    local doc search
search fetch <url>                     readable page extraction
search social <query>                  social/Twitter search
search flights <origin> <dest> <date>  flight fares (optional)
search rewards-flights <o> <d>         award flights (optional)
search hooks install|uninstall|status  agent session hooks
search install <target>                install optional domains
search config                          config management
search inspect tools                   backend diagnostics
search history                         prior runs
search ambient-context                 emit session context
```

With no arguments, `search` shows a compact status dashboard.

---

## Backends

| Capability | Providers |
|-----------|-----------|
| Web search | Exa (free MCP + paid API), Google Search grounding (Pi Antigravity account or Gemini API key), Brave (free tier), Gemini (API + cookie fallback), Perplexity |
| Grounded research | Google Search grounding with URL context and claim citations; retrieval-only fallback |
| Code search | Exa Context API, Context7 (free), DeepWiki (free) |
| Local docs | QMD SDK (BM25 + vector + reranking) |
| Page extraction | Readability, Jina Reader, Firecrawl (with `firecrawlApiKey`), Gemini URL Context |
| Social | Bird SDK (Chrome/Safari cookie auth) |
| Flights | Fli Python SDK (Google Flights) |
| Rewards flights | Seats.aero API |
| GitHub repos | Clone + `gh` API fallback |
| PDF | Text extraction via unpdf |

### Secret management

Runtime secret resolution from 1Password or fnox. No plaintext on disk.

Environment and configuration values are read on every lookup. Successful
external-store lookups are cached for at most 60 seconds, scoped to the config
path, working directory, credential field, and store reference. Missing values
are not cached. Call the exported `clearSecretCache()` after rotating an
external-store credential to invalidate the cache immediately.

```bash
search config set-secret-ref exaApiKey op 'op://vault/exa/API Key'
search config set-secret-ref braveApiKey op 'op://vault/brave/api key'
search inspect tools --json   # verify resolution
```

---

## FAQ

### How is this different from MCP?

MCP gives you a flat list of tools. The agent has to pick the right one, handle failures, and parse untyped output. `srch` gives the agent a typed domain model: one interface for retrieval, automatic fallback across providers, discriminated union results, and grounded evidence with provenance. Fewer decisions for the agent, better results. The `search` CLI exposes the same model for shell workflows.

### Why TypeScript?

Codeact-style agents write and execute code. TypeScript gives them type safety, autocomplete, and a stable API contract. The SDK is the agent interface. The CLI is just a convenience wrapper.

### Do I need API keys?

Not to start. The default web strategy uses free providers first (Exa MCP, Brave free tier, Gemini cookie fallback). If you are signed in to Antigravity in Pi, Google Search grounding and `--research` work without a key. Add keys for higher quality or rate limits.

### Can I add my own retrieval sources?

Yes. `defineSource()` creates a typed source adapter. Bundle it into a module with `defineModule()` and load it through `srch.config.ts`. No forking needed.

### How does config work?

Config is code. Drop a `srch.config.ts` in your project root. It exports a `defineConfig(...)` call with full TypeScript checking. No YAML, no JSON schema, no manifest language.

### What about flights?

Flights is an optional domain backed by a Python SDK (`fli`). Run `search install flights` to set it up. It stays out of the base install so the core package is lean.

### Is it just for agents?

No. The `search` CLI works great for humans and shell scripts. But the `srch` SDK is designed agent-first: typed requests and results, explicit empty states, structured error suggestions, and session hooks for ambient context injection.

### What agent runtimes are supported?

Session hooks work with Claude Code, Codex, and pi today. The hook adapter model is generic, so adding new runtimes is straightforward.

---

## License

Released under the [MIT License](LICENSE).
