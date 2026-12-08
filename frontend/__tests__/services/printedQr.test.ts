import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authService from "@/services/auth";
import {
  extractApiErrorMessage,
  requestPrintedQrCard,
} from "@/services/printedQr";

describe("services/printedQr", () => {
  let performLogoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    performLogoutSpy = vi
      .spyOn(authService, "performLogout")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("extracts API error detail from string, validation arrays, status fallback and default message", async () => {
    expect(
      await extractApiErrorMessage(
        {
          status: 400,
          json: vi.fn().mockResolvedValue({ detail: "Erro direto" }),
        } as unknown as Response,
        "Padrao"
      )
    ).toBe("Erro direto");

    expect(
      await extractApiErrorMessage(
        {
          status: 422,
          json: vi
            .fn()
            .mockResolvedValue({ detail: [{ msg: "Campo invalido" }, {}] }),
        } as unknown as Response,
        "Padrao"
      )
    ).toBe("Campo invalido, Dados inválidos.");

    expect(
      await extractApiErrorMessage(
        {
          status: 403,
          json: vi.fn().mockRejectedValue(new Error("no json")),
        } as unknown as Response,
        "Padrao",
        { 403: "Proibido" }
      )
    ).toBe("Proibido");

    expect(
      await extractApiErrorMessage(
        {
          status: 500,
          json: vi.fn().mockResolvedValue({}),
        } as unknown as Response,
        "Padrao",
        { 403: "Proibido" }
      )
    ).toBe("Padrao");
  });

  it("requests printed QR card with cookies and handles 401, HTTP errors, null JSON and valid response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: vi.fn().mockResolvedValue({ detail: "Aluno nao encontrado" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue(null),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          matricula: "20241EWBJ0001",
          card_version: 3,
          qr_token: "printed-jwt-3",
          qr_type: "printed",
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    expect(
      await requestPrintedQrCard("https://api.ifpe.edu.br/qr", {
        defaultError: "Falha",
      })
    ).toBeNull();
    expect(performLogoutSpy).toHaveBeenCalledTimes(1);

    await expect(
      requestPrintedQrCard("https://api.ifpe.edu.br/qr", {
        defaultError: "Falha",
      })
    ).rejects.toThrow("Aluno nao encontrado");

    await expect(
      requestPrintedQrCard("https://api.ifpe.edu.br/qr", {
        defaultError: "Falha",
      })
    ).rejects.toThrow("QR Code impresso não retornado pelo servidor.");

    const data = await requestPrintedQrCard("https://api.ifpe.edu.br/qr", {
      method: "POST",
      defaultError: "Falha",
    });
    expect(data).toEqual({
      matricula: "20241EWBJ0001",
      card_version: 3,
      qr_token: "printed-jwt-3",
      qr_type: "printed",
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://api.ifpe.edu.br/qr",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
      })
    );
  });
});
