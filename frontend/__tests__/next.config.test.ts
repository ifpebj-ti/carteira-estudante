import { afterEach, describe, expect, it, vi } from "vitest";

interface HeaderEntry {
  key: string;
  value: string;
}

interface HeaderRule {
  source: string;
  headers: HeaderEntry[];
}

interface LoadedNextConfig {
  poweredByHeader: boolean;
  headers: () => Promise<HeaderRule[]>;
}

async function loadNextConfig(): Promise<LoadedNextConfig> {
  vi.resetModules();
  const imported = (await import("../next.config.js")) as {
    default?: LoadedNextConfig;
  } & LoadedNextConfig;
  return imported.default ?? imported;
}

describe("next.config.js security headers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("disables X-Powered-By header and hardens CSP in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");

    const config = await loadNextConfig();
    expect(config.poweredByHeader).toBe(false);

    const rules = await config.headers();
    expect(rules).toHaveLength(1);
    expect(rules[0]?.source).toBe("/(.*)");

    const headerMap = new Map(
      rules[0]?.headers.map((entry) => [entry.key, entry.value])
    );

    expect(headerMap.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headerMap.get("X-Frame-Options")).toBe("DENY");
    expect(headerMap.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(headerMap.get("Permissions-Policy")).toBe(
      "camera=(self), microphone=(), geolocation=()"
    );
    expect(headerMap.get("Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains; preload"
    );

    const csp = headerMap.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'"
    );
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("fonts.googleapis.com");
    expect(csp).toContain("font-src 'self'");
    expect(csp).not.toContain("fonts.gstatic.com");
    expect(csp).toContain("connect-src 'self' https://api.ifpe.edu.br");
    expect(csp).not.toContain("fastly.jsdelivr.net");
    expect(csp).not.toContain("cdn.jsdelivr.net");
    expect(csp).not.toContain("svgrepo.com");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("omits HSTS and allows unsafe-eval only outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_API_URL", "");

    const config = await loadNextConfig();
    const rules = await config.headers();
    const headerMap = new Map(
      rules[0]?.headers.map((entry) => [entry.key, entry.value])
    );

    expect(headerMap.has("Strict-Transport-Security")).toBe(false);
    const csp = headerMap.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' http://localhost:8000");
  });
});
