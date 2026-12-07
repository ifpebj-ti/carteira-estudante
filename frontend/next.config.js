const { execSync } = require("child_process");

function resolveAppVersion() {
  const envVersion = process.env.NEXT_PUBLIC_APP_VERSION?.trim();
  if (envVersion && envVersion !== "dev") {
    return envVersion;
  }

  try {
    const gitTag = execSync("git describe --tags --abbrev=0", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (gitTag) {
      return gitTag;
    }
  } catch {
    // Sem repositório Git disponível no contexto de build (ex.: Docker build em ./frontend)
  }

  return envVersion || "dev";
}

/** @type {import('next').NextConfig} */
function parseUrlOrigin(rawUrl) {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    return {
      origin: parsed.origin,
      pattern: {
        protocol: parsed.protocol.replace(":", ""),
        hostname: parsed.hostname,
        ...(parsed.port ? { port: parsed.port } : {}),
      },
    };
  } catch {
    return null;
  }
}

const apiUrlInfo = parseUrlOrigin(
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
);
const photoBaseInfo = parseUrlOrigin(process.env.NEXT_PUBLIC_PHOTO_BASE_URL);
const isLocalApi =
  !apiUrlInfo ||
  apiUrlInfo.pattern.hostname === "localhost" ||
  apiUrlInfo.pattern.hostname === "127.0.0.1";

const remotePatterns = [
  {
    protocol: "https",
    hostname: "images.unsplash.com",
  },
  {
    protocol: "https",
    hostname: "**.oraclecloud.com",
  },
  ...(isLocalApi
    ? [
        {
          protocol: "http",
          hostname: "localhost",
          port: "8000",
        },
        {
          protocol: "http",
          hostname: "127.0.0.1",
          port: "8000",
        },
      ]
    : []),
  ...(apiUrlInfo ? [apiUrlInfo.pattern] : []),
  ...(photoBaseInfo ? [photoBaseInfo.pattern] : []),
];

const imgSources = Array.from(
  new Set([
    "'self'",
    "data:",
    "blob:",
    ...(apiUrlInfo ? [apiUrlInfo.origin] : []),
    ...(photoBaseInfo ? [photoBaseInfo.origin] : []),
    ...(isLocalApi ? ["http://localhost:8000", "http://127.0.0.1:8000"] : []),
    "https://*.oraclecloud.com",
    "https://images.unsplash.com",
  ])
).join(" ");

const nextConfig = {
  poweredByHeader: false,
  output: "standalone",
  env: {
    NEXT_PUBLIC_APP_VERSION: resolveAppVersion(),
  },
  images: {
    remotePatterns,
  },
  // Security Headers aligned with OWASP guidelines
  async headers() {
    const isProduction = process.env.NODE_ENV === "production";
    const apiOrigin = apiUrlInfo ? apiUrlInfo.origin : "http://localhost:8000";
    // 'unsafe-eval' é restringido apenas ao modo dev; em produção permanecem apenas
    // 'unsafe-inline' (hidratação estática do Next.js App Router e styles inline do next/image/qr-scanner)
    // e 'wasm-unsafe-eval' (instanciação local de /wasm/zxing_reader.wasm).
    const scriptSources = [
      "'self'",
      "'unsafe-inline'",
      ...(isProduction ? [] : ["'unsafe-eval'"]),
      "'wasm-unsafe-eval'",
    ].join(" ");

    const securityHeaders = [
      // Prevent XSS / MIME sniffing attacks
      {
        key: "X-Content-Type-Options",
        value: "nosniff",
      },
      // Prevent clickjacking
      {
        key: "X-Frame-Options",
        value: "DENY",
      },
      // Referrer Policy
      {
        key: "Referrer-Policy",
        value: "strict-origin-when-cross-origin",
      },
      // Permissions Policy
      {
        key: "Permissions-Policy",
        value: "camera=(self), microphone=(), geolocation=()",
      },
      // Content Security Policy (sem CDNs externas não utilizadas)
      {
        key: "Content-Security-Policy",
        value: [
          "default-src 'self'",
          `script-src ${scriptSources}`,
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          `img-src ${imgSources}`,
          "media-src 'self' data: blob:",
          `connect-src 'self' ${apiOrigin}`,
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
        ].join("; "),
      },
    ];

    // OWASP Strict-Transport-Security (HSTS)
    // We only enable this in production because it completely breaks localhost testing
    if (isProduction) {
      securityHeaders.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      });
    }

    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

module.exports = nextConfig;
