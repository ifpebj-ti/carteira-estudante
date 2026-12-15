import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authService from "@/services/auth";
import { ApiError } from "@/services/api";
import {
  getPasswordChecks,
  getUtf8ByteLength,
  redirectToLoginWithNotice,
  requestChangePassword,
  requestForgotPassword,
  requestResetPassword,
  resolveLoginNoticeMessage,
  validateNewPassword,
} from "@/services/password";

describe("services/password", () => {
  let performLogoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
    performLogoutSpy = vi
      .spyOn(authService, "performLogout")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("validates password length, backend UTF-8 bound and complexity checklist", () => {
    expect(validateNewPassword("Ab1!")).toBe(
      "A senha deve conter pelo menos 8 caracteres."
    );
    expect(validateNewPassword(`${"Aa1!".repeat(18)}x`)).toBe(
      "A senha é muito longa. Utilize uma senha mais curta."
    );
    expect(validateNewPassword("Aa1!" + "á".repeat(36))).toBe(
      "A senha é muito longa. Utilize uma senha mais curta."
    );
    expect(getUtf8ByteLength("Abcd123!")).toBe(8);
    expect(validateNewPassword("abcdefgh")).toBe(
      "A senha deve incluir letra maiúscula, minúscula, número e caractere especial."
    );
    expect(validateNewPassword("ABCDEFGH1!")).toBe(
      "A senha deve incluir letra maiúscula, minúscula, número e caractere especial."
    );
    expect(validateNewPassword("Abcdefgh!")).toBe(
      "A senha deve incluir letra maiúscula, minúscula, número e caractere especial."
    );
    expect(validateNewPassword("Abcdefgh1")).toBe(
      "A senha deve incluir letra maiúscula, minúscula, número e caractere especial."
    );
    expect(validateNewPassword("Senha@2026")).toBeNull();

    const checksEmpty = getPasswordChecks("");
    expect(checksEmpty).toHaveLength(5);
    expect(checksEmpty.every((item) => !item.met)).toBe(true);
    const checksValid = getPasswordChecks("Senha@2026");
    expect(checksValid.every((item) => item.met)).toBe(true);
  });

  it("resolves login notice messages and redirects safely", () => {
    expect(resolveLoginNoticeMessage(undefined)).toBeNull();
    expect(resolveLoginNoticeMessage("   ")).toBeNull();
    expect(resolveLoginNoticeMessage("other")).toBeNull();
    expect(resolveLoginNoticeMessage("password-changed")).toBe(
      "Senha alterada com sucesso. Faça login novamente com a nova senha."
    );
    expect(resolveLoginNoticeMessage(" PASSWORD-RESET ")).toBe(
      "Senha redefinida com sucesso. Faça login com a nova senha."
    );

    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: assignMock },
    });
    redirectToLoginWithNotice("password-changed");
    expect(assignMock).toHaveBeenCalledWith("/?notice=password-changed");

    vi.stubGlobal("window", undefined);
    expect(() => redirectToLoginWithNotice("password-reset")).not.toThrow();
  });

  it("calls /change-password and handles 200, 400, 422, 429 and 401", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ message: "Troca efetuada." }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockRejectedValue(new Error("invalid json")),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: vi.fn().mockResolvedValue({ detail: "Mesma senha" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
      });
    vi.stubGlobal("fetch", fetchMock);

    expect(
      await requestChangePassword({
        current_password: "Old@1234",
        new_password: "New@1234",
      })
    ).toEqual({ message: "Troca efetuada." });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://api.ifpe.edu.br/api/v1/auth/change-password",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
      })
    );

    expect(
      await requestChangePassword({
        current_password: "Old@1234",
        new_password: "New@1234",
      })
    ).toEqual({ message: "Senha alterada com sucesso. Faça login novamente." });

    await expect(
      requestChangePassword({
        current_password: "err",
        new_password: "New@1234",
      })
    ).rejects.toThrow("Senha atual incorreta.");

    await expect(
      requestChangePassword({
        current_password: "Old@1234",
        new_password: "Old@1234",
      })
    ).rejects.toThrow("Mesma senha");

    await expect(
      requestChangePassword({
        current_password: "Old@1234",
        new_password: "New@1234",
      })
    ).rejects.toThrow(
      "Muitas tentativas. Aguarde 1 minuto antes de tentar novamente."
    );

    expect(
      await requestChangePassword({
        current_password: "Old@1234",
        new_password: "New@1234",
      })
    ).toEqual({ message: "", unauthorized: true });
    expect(performLogoutSpy).toHaveBeenCalledTimes(1);
  });

  it("calls /forgot-password and /reset-password with expected status handling", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ message: "Instrucoes enviadas." }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockRejectedValue(new Error("invalid json")),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ message: "Redefinida." }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockRejectedValue(new Error("invalid json")),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      });
    vi.stubGlobal("fetch", fetchMock);

    expect(await requestForgotPassword(" 20241EWBJ0001 ")).toBe(
      "Instrucoes enviadas."
    );
    expect(await requestForgotPassword("20241EWBJ0001")).toBe(
      "Se a conta existir e estiver ativa, enviaremos as instruções para redefinição de senha."
    );
    await expect(requestForgotPassword("20241EWBJ0001")).rejects.toThrow(
      "Muitas solicitações. Aguarde 1 minuto antes de tentar novamente."
    );

    expect(
      await requestResetPassword({ token: "tok", new_password: "New@1234" })
    ).toBe("Redefinida.");
    expect(
      await requestResetPassword({ token: "tok", new_password: "New@1234" })
    ).toBe("Senha redefinida com sucesso. Faça login com a nova senha.");

    try {
      await requestResetPassword({ token: "tok", new_password: "New@1234" });
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(400);
      expect((err as ApiError).message).toBe(
        "Link inválido, expirado (30 minutos) ou já utilizado."
      );
    }
  });
});
