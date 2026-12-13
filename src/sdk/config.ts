import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveSecret } from "../lib/core/secrets.js";
import type { SecretField } from "../lib/core/config.js";
import { createTraceSink } from "../lib/trace.js";
import type { AgentAdapter } from "./agent.js";
import { coreModule } from "./modules/core.js";
import type { AnySource, AnyStrategy, Domain, HttpClient, Module, SecretResolver, SourceContext, SrchConfig } from "./types.js";

export type CreateClientOptions = {
  trace?: boolean;
  http?: HttpClient;
  secrets?: SecretResolver;
  sources?: AnySource[];
  strategies?: AnyStrategy[];
  domains?: Domain[];
  config?: SrchConfig;
  agentAdapters?: AgentAdapter[];
  /**
   * Read signed-in accounts from local agent auth stores (Pi's Antigravity login).
   * Defaults to on for the default runtime and off when HTTP or secrets are injected.
   */
  localAuth?: boolean;
};

export type LoadConfigOptions = {
  cwd?: string;
  path?: string;
};

const CONFIG_FILENAMES = [
  "srch.config.ts",
  "srch.config.mts",
  "srch.config.js",
  "srch.config.mjs"
] as const;

const SECRET_FIELDS = new Set<SecretField>([
  "exaApiKey",
  "perplexityApiKey",
  "geminiApiKey",
  "braveApiKey",
  "seatsAeroApiKey",
  "firecrawlApiKey"
]);

function isSecretField(name: string): name is SecretField {
  return SECRET_FIELDS.has(name as SecretField);
}

const defaultSecrets: SecretResolver = {
  async resolve(name, signal) {
    signal?.throwIfAborted();
    if (!isSecretField(name)) return Promise.resolve(null);
    return resolveSecret(name, signal);
  }
};

const defaultHttp: HttpClient = {
  fetch: (input, init) => globalThis.fetch(input, init)
};

export function createSourceContext(options: CreateClientOptions = {}): SourceContext {
  return {
    secrets: options.secrets ?? defaultSecrets,
    trace: createTraceSink(options.trace ?? false),
    http: options.http ?? defaultHttp,
    allowLocalGitHub: options.http === undefined && options.secrets === undefined,
    allowLocalAuth: options.localAuth ?? (options.http === undefined && options.secrets === undefined)
  };
}

function dedupeByName<T extends { name: string }>(items: T[]): T[] {
  const byName = new Map<string, T>();
  for (const item of items) byName.set(item.name, item);
  return [...byName.values()];
}

export function expandModules(modules: Module[]): Pick<Required<SrchConfig>, "sources" | "strategies" | "domains"> {
  return {
    sources: modules.flatMap((module) => module.sources),
    strategies: modules.flatMap((module) => module.strategies),
    domains: modules.flatMap((module) => module.domains)
  };
}

export function resolveConfig(options: CreateClientOptions = {}): Required<Pick<SrchConfig, "sources" | "strategies" | "domains">> & { defaults?: SrchConfig["defaults"] } {
  const config = options.config;
  const modules = config?.modules ?? [coreModule];
  const expanded = expandModules(modules);

  const configSources = dedupeByName([...expanded.sources, ...(config?.sources ?? [])]);
  const configStrategies = dedupeByName([...expanded.strategies, ...(config?.strategies ?? [])]);
  const configDomains = dedupeByName([...expanded.domains, ...(config?.domains ?? [])]);

  const sources = options.sources ? [...options.sources] : configSources;
  const strategies = options.strategies ? [...options.strategies] : configStrategies;
  const domains = options.domains ? [...options.domains] : configDomains;

  const sourceNames = new Set(sources.map((source) => source.name));
  const strategyNames = new Set(strategies.map((strategy) => strategy.name));
  const explicitDomainNames = new Set([
    ...(options.domains ?? []),
    ...(config?.domains ?? []),
    ...(config?.modules?.flatMap((module) => module.domains) ?? [])
  ].map((domain) => domain.name));
  for (const domain of domains) {
    if (!explicitDomainNames.has(domain.name)) continue;
    if (!domain.strategies.includes(domain.defaultStrategy)) {
      throw new Error(`Domain ${domain.name} must list its default strategy ${domain.defaultStrategy}`);
    }
    for (const name of domain.strategies) {
      const strategy = strategies.find((item) => item.name === name);
      if (!strategy) throw new Error(`Domain ${domain.name} references unknown strategy ${name}`);
      if (strategy.domain !== domain.name) throw new Error(`Strategy ${name} belongs to domain ${strategy.domain}, not ${domain.name}`);
    }
    if (domain.sources.length === 0) throw new Error(`Domain ${domain.name} requires at least one source`);
    for (const name of domain.sources) {
      if (!sourceNames.has(name)) throw new Error(`Domain ${domain.name} references unknown source ${name}`);
    }
  }
  const actionableDomains = domains.filter((domain) => (
    strategyNames.has(domain.defaultStrategy)
    && domain.sources.some((sourceName) => sourceNames.has(sourceName))
  ));

  if (sources.length === 0) throw new Error("createClient requires at least one source");
  if (strategies.length === 0) throw new Error("createClient requires at least one strategy");
  if (actionableDomains.length === 0) throw new Error("createClient requires at least one actionable domain");
  if (config?.defaults?.domain && !actionableDomains.some((domain) => domain.name === config.defaults!.domain)) {
    throw new Error(`Default domain ${config.defaults.domain} is not registered`);
  }
  if (config?.defaults?.strategy && !strategyNames.has(config.defaults.strategy)) {
    throw new Error(`Default strategy ${config.defaults.strategy} is not registered`);
  }

  return {
    sources: [...sources],
    strategies: [...strategies],
    domains: actionableDomains,
    defaults: config?.defaults
  };
}

export function findConfigPath(startDir = process.cwd()): string | null {
  let current = resolve(startDir);

  while (true) {
    for (const filename of CONFIG_FILENAMES) {
      const candidate = join(current, filename);
      if (existsSync(candidate)) return candidate;
    }

    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function unwrapDefault(value: unknown): unknown {
  let current = value;

  while (current && typeof current === "object") {
    const record = current as Record<string, unknown>;
    if ("default" in record) {
      current = record.default;
      continue;
    }
    if ("config" in record) {
      current = record.config;
      continue;
    }
    break;
  }

  return current;
}

function normalizeImportedConfig(module: unknown, filePath: string): SrchConfig {
  const candidate = unwrapDefault(module);

  if (!candidate || typeof candidate !== "object") {
    throw new Error(`Config ${filePath} must export an object or default object`);
  }

  return candidate as SrchConfig;
}

export async function loadConfig(options: LoadConfigOptions = {}): Promise<SrchConfig | null> {
  const filePath = options.path ?? findConfigPath(options.cwd);
  if (!filePath) return null;

  const { tsImport } = await import("tsx/esm/api");
  const imported = await tsImport(pathToFileURL(filePath).href, import.meta.url);
  return normalizeImportedConfig(imported, filePath);
}
