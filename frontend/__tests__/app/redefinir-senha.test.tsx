import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RedefinirSenhaPage from "@/app/redefinir-senha/page";

const pushMock = vi.fn();
let searchParamsMock = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
  }),
  useSearchParams: () => searchParamsMock,
}));

describe("app/redefinir-senha/page", () => {
  beforeEach(() => {
    pushMock.mockReset();
    searchParamsMock = new URLSearchParams();
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("blocks form when token query param is missing or blank", () => {
    const viewMissing = render(<RedefinirSenhaPage />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Link de redefinição ausente ou inválido."
    );
    viewMissing.unmount();

    searchParamsMock = new URLSearchParams("token=   ");
    render(<RedefinirSenhaPage />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Link de redefinição ausente ou inválido."
    );
    expect(
      screen.getByRole("link", { name: /solicitar novo link/i })
    ).toHaveAttribute("href", "/esqueci-senha");
    expect(screen.queryByLabelText("Nova senha")).not.toBeInTheDocument();
  });

  it("validates password rules and confirmation before calling /reset-password", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    searchParamsMock = new URLSearchParams("token=valid-reset-token");

    render(<RedefinirSenhaPage />);

    const submitBtn = screen.getByRole("button", { name: /redefinir senha/i });

    await user.type(screen.getByLabelText("Nova senha"), "123");
    await user.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A senha deve conter pelo menos 8 caracteres."
    );

    await user.clear(screen.getByLabelText("Nova senha"));
    await user.type(screen.getByLabelText("Nova senha"), "Senha@2026");
    await user.type(
      screen.getByLabelText("Confirmar nova senha"),
      "Outra@2026"
    );
    await user.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A confirmação da nova senha não confere."
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles 400 expired link with back-to-forgot link, 429, non-Error and 200 redirect", async () => {
    const user = userEvent.setup();
    let resolvePending!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      // 400 invalid/expired token
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      // 429 rate limit
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      // non-Error rejection
      .mockRejectedValueOnce("raw-reset-error")
      // 200 OK pending
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePending = resolve;
        })
      );
    vi.stubGlobal("fetch", fetchMock);
    searchParamsMock = new URLSearchParams("token=reset-token-123");

    render(<RedefinirSenhaPage />);

    await user.type(screen.getByLabelText("Nova senha"), "Senha@2026");
    await user.type(
      screen.getByLabelText("Confirmar nova senha"),
      "Senha@2026"
    );
    const submitBtn = screen.getByRole("button", { name: /redefinir senha/i });

    await user.click(submitBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Link inválido, expirado (30 minutos) ou já utilizado."
    );
    expect(
      screen.getByRole("link", { name: /voltar para esqueci minha senha/i })
    ).toHaveAttribute("href", "/esqueci-senha");

    await user.click(submitBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Muitas tentativas. Aguarde 1 minuto antes de tentar novamente."
    );

    await user.click(submitBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Erro inesperado ao redefinir a senha."
    );

    await user.click(submitBtn);
    expect(
      screen.getByRole("button", { name: /redefinindo\.\.\./i })
    ).toBeDisabled();

    resolvePending({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ message: "Senha redefinida." }),
    });

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/?notice=password-reset");
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      "https://api.ifpe.edu.br/api/v1/auth/reset-password",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          token: "reset-token-123",
          new_password: "Senha@2026",
        }),
      })
    );
  });
});
