import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EsqueciSenhaPage from "@/app/esqueci-senha/page";

describe("app/esqueci-senha/page", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("validates blank identifier and renders neutral message on 200 OK", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({
        message:
          "Se a conta existir e estiver ativa, enviaremos as instruções para redefinição de senha.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<EsqueciSenhaPage />);

    expect(
      screen.getByRole("link", { name: /voltar ao login/i })
    ).toHaveAttribute("href", "/");

    await user.type(
      screen.getByLabelText(/matrícula, e-mail ou login/i),
      "   "
    );
    await user.click(
      screen.getByRole("button", { name: /enviar link de recuperação/i })
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Informe sua matrícula, e-mail ou login."
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/matrícula, e-mail ou login/i));
    await user.type(
      screen.getByLabelText(/matrícula, e-mail ou login/i),
      "20241EWBJ0001"
    );
    await user.click(
      screen.getByRole("button", { name: /enviar link de recuperação/i })
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Se a conta existir e estiver ativa, enviaremos as instruções para redefinição de senha."
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.ifpe.edu.br/api/v1/auth/forgot-password",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ identifier: "20241EWBJ0001" }),
      })
    );
  });

  it("handles 429 rate limit, loading state and non-Error rejection", async () => {
    const user = userEvent.setup();
    let resolvePending!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePending = resolve;
        })
      )
      .mockRejectedValueOnce("raw-forgot-error");
    vi.stubGlobal("fetch", fetchMock);

    render(<EsqueciSenhaPage />);

    await user.type(
      screen.getByLabelText(/matrícula, e-mail ou login/i),
      "aluno@ifpe.edu.br"
    );
    const submitBtn = screen.getByRole("button", {
      name: /enviar link de recuperação/i,
    });
    await user.click(submitBtn);

    expect(
      screen.getByRole("button", { name: /enviando instruções\.\.\./i })
    ).toBeDisabled();

    resolvePending({
      ok: false,
      status: 429,
      json: vi.fn().mockRejectedValue(new Error("no json")),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Muitas solicitações. Aguarde 1 minuto antes de tentar novamente."
    );

    await user.click(
      screen.getByRole("button", { name: /enviar link de recuperação/i })
    );
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Erro inesperado ao solicitar recuperação de senha."
      );
    });
  });
});
