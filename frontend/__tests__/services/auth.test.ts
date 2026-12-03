import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GOOGLE_SSO_ERROR_MESSAGE,
  decodeJwtPayload,
  getApiBaseUrl,
  getEffectiveRole,
  isOperatorSession,
  performLogout,
  resolveGoogleSsoErrorMessage,
  resolveHomeRoute,
} from "@/services/auth";

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function createJwt(payload: Record<string, unknown>): string {
  const header = encodeBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = encodeBase64Url(JSON.stringify(payload));
  return `${header}.${body}.signature`;
}

describe("services/auth", () => {
  const originalLocation = window.location;

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  describe("decodeJwtPayload", () => {
    it("decodes a valid JWT payload including UTF-8 characters", () => {
      const futureExp = Math.floor(Date.now() / 1000) + 3600;
      const token = createJwt({
        sub: "42",
        account_type: "pessoa",
        role: "Coordenação",
        exp: futureExp,
      });

      const payload = decodeJwtPayload(token);
      expect(payload).toEqual({
        sub: "42",
        account_type: "pessoa",
        role: "Coordenação",
        exp: futureExp,
      });
    });

    it("returns null for expired tokens", () => {
      const pastExp = Math.floor(Date.now() / 1000) - 10;
      const token = createJwt({
        sub: "42",
        account_type: "pessoa",
        exp: pastExp,
      });

      expect(decodeJwtPayload(token)).toBeNull();
    });

    it("returns null for malformed or incomplete JWT strings", () => {
      expect(decodeJwtPayload("invalid")).toBeNull();
      expect(decodeJwtPayload("a..c")).toBeNull();
      expect(decodeJwtPayload("a.not-valid-base64.c")).toBeNull();
      expect(decodeJwtPayload(`a.${encodeBase64Url("not-json")}.c`)).toBeNull();
    });

    it("decodes JWT payload without exp claim", () => {
      const token = createJwt({
        sub: "99",
        account_type: "operador",
        role: "ADMIN",
      });
      expect(decodeJwtPayload(token)).toEqual({
        sub: "99",
        account_type: "operador",
        role: "ADMIN",
      });
    });
  });

  describe("getEffectiveRole", () => {
    it("prefers role over perfil and falls back to perfil", () => {
      expect(getEffectiveRole({ role: "ADMIN", perfil: "PORTEIRO" })).toBe(
        "ADMIN"
      );
      expect(getEffectiveRole({ perfil: "PORTEIRO" })).toBe("PORTEIRO");
      expect(getEffectiveRole({})).toBeUndefined();
    });
  });

  describe("resolveHomeRoute", () => {
    it("resolves route for pessoa accounts", () => {
      expect(resolveHomeRoute("pessoa", "ALUNO")).toBe("/mobile/aluno");
      expect(resolveHomeRoute("pessoa", "PROFESSOR")).toBe("/mobile/aluno");
    });

    it("resolves routes for operador accounts case-insensitively", () => {
      expect(resolveHomeRoute("operador", "ADMIN")).toBe("/admin");
      expect(resolveHomeRoute("operador", "admin")).toBe("/admin");
      expect(resolveHomeRoute("operador", "PORTEIRO")).toBe("/mobile/leitor");
    });

    it("supports legacy OAuth tokens without account_type", () => {
      expect(resolveHomeRoute(undefined, "ADMIN")).toBe("/admin");
      expect(resolveHomeRoute(null, "PORTEIRO")).toBe("/mobile/leitor");
    });

    it("returns null for unknown account types or roles", () => {
      expect(resolveHomeRoute("operador", "DESCONHECIDO")).toBeNull();
      expect(resolveHomeRoute("operador", null)).toBeNull();
      expect(resolveHomeRoute("desconhecido", "ADMIN")).toBeNull();
      expect(resolveHomeRoute(null, null)).toBeNull();
    });
  });

  describe("isOperatorSession", () => {
    it("distinguishes operators from pessoa accounts", () => {
      expect(
        isOperatorSession({ account_type: "operador", role: "ADMIN" })
      ).toBe(true);
      expect(isOperatorSession({ account_type: "pessoa", role: "ADMIN" })).toBe(
        false
      );
      expect(isOperatorSession({ perfil: "ADMIN" })).toBe(true);
      expect(isOperatorSession({ perfil: "porteiro" })).toBe(true);
      expect(isOperatorSession({ role: "ALUNO" })).toBe(false);
    });
  });

  describe("getApiBaseUrl", () => {
    it("uses NEXT_PUBLIC_API_URL when configured and falls back to localhost", () => {
      vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
      expect(getApiBaseUrl()).toBe("https://api.ifpe.edu.br");

      vi.stubEnv("NEXT_PUBLIC_API_URL", "");
      expect(getApiBaseUrl()).toBe("http://localhost:8000");
    });
  });

  describe("performLogout", () => {
    it("clears legacy token from localStorage and redirects to backend logout", () => {
      vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
      localStorage.setItem("token", "legacy-jwt-token");

      const mockLocation = { href: "http://localhost:3000/mobile/aluno" };
      Object.defineProperty(window, "location", {
        configurable: true,
        value: mockLocation,
      });

      performLogout();

      expect(localStorage.getItem("token")).toBeNull();
      expect(mockLocation.href).toBe(
        "https://api.ifpe.edu.br/api/v1/auth/logout"
      );
    });

    it("does nothing when window is undefined (SSR)", () => {
      vi.stubGlobal("window", undefined);
      expect(() => performLogout()).not.toThrow();
    });
  });

  describe("resolveGoogleSsoErrorMessage", () => {
    it("returns null when error code is empty or omitted", () => {
      expect(resolveGoogleSsoErrorMessage(undefined)).toBeNull();
      expect(resolveGoogleSsoErrorMessage(null)).toBeNull();
      expect(resolveGoogleSsoErrorMessage("")).toBeNull();
      expect(resolveGoogleSsoErrorMessage("   ")).toBeNull();
    });

    it("maps known Google SSO error codes case-insensitively", () => {
      expect(resolveGoogleSsoErrorMessage("unauthorized_domain")).toBe(
        "Acesso restrito aos domínios de e-mail autorizados pelo sistema."
      );
      expect(resolveGoogleSsoErrorMessage(" USER_NOT_FOUND ")).toBe(
        "Seu usuário não foi encontrado na base do sistema. Entre em contato com a coordenação/TI."
      );
      expect(resolveGoogleSsoErrorMessage("user_inactive")).toBe(
        "Sua conta está desativada no sistema. Entre em contato com a coordenação/TI."
      );
      expect(resolveGoogleSsoErrorMessage("unverified_email")).toBe(
        "Seu e-mail do Google ainda não foi verificado. Verifique sua conta e tente novamente."
      );
      expect(resolveGoogleSsoErrorMessage("access_denied")).toBe(
        "Login cancelado ou permissão negada na conta Google."
      );
      expect(resolveGoogleSsoErrorMessage("oauth_failed")).toBe(
        DEFAULT_GOOGLE_SSO_ERROR_MESSAGE
      );
    });

    it("falls back to generic message for unknown error codes", () => {
      expect(resolveGoogleSsoErrorMessage("unexpected_provider_error")).toBe(
        DEFAULT_GOOGLE_SSO_ERROR_MESSAGE
      );
    });
  });
});
