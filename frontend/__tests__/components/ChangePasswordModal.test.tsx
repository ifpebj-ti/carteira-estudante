import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangePasswordModal } from "@/components/ui/ChangePasswordModal";
import * as passwordService from "@/services/password";

describe("components/ui/ChangePasswordModal", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders nothing when closed and closes on Escape, close button and backdrop when open", async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ChangePasswordModal isOpen={false} onClose={onClose} />
    );
    expect(
      screen.queryByRole("dialog", { name: "Alterar Senha" })
    ).not.toBeInTheDocument();

    rerender(<ChangePasswordModal isOpen={true} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Alterar Senha" });
    expect(dialog).toBeInTheDocument();

    // Non-escape key and inner click should not close
    fireEvent.click(screen.getByText("Requisitos da nova senha:"));
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Fechar janela de alteração de senha",
      })
    );
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("validates fields client-side and toggles password visibility", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<ChangePasswordModal isOpen={true} onClose={vi.fn()} />);

    const submitBtn = screen.getByRole("button", {
      name: /salvar nova senha/i,
    });

    // Empty current password
    await user.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Informe sua senha atual."
    );

    // Invalid new password policy
    await user.type(screen.getByLabelText("Senha atual"), "Old@1234");
    await user.type(screen.getByLabelText("Nova senha"), "fraca");
    await user.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A senha deve conter pelo menos 8 caracteres."
    );

    // New password same as current
    await user.clear(screen.getByLabelText("Nova senha"));
    await user.type(screen.getByLabelText("Nova senha"), "Old@1234");
    await user.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A nova senha deve ser diferente da senha atual."
    );

    // Confirmation mismatch
    await user.clear(screen.getByLabelText("Nova senha"));
    await user.type(screen.getByLabelText("Nova senha"), "New@1234");
    await user.type(
      screen.getByLabelText("Confirmar nova senha"),
      "Diferente@1"
    );
    await user.click(submitBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A confirmação da nova senha não confere."
    );

    expect(fetchMock).not.toHaveBeenCalled();

    // Toggle password visibility on Nova senha
    const toggleNewBtn = screen.getByRole("button", {
      name: "Mostrar Nova senha",
    });
    await user.click(toggleNewBtn);
    expect(screen.getByLabelText("Nova senha")).toHaveAttribute("type", "text");
    await user.click(
      screen.getByRole("button", { name: "Ocultar Nova senha" })
    );
    expect(screen.getByLabelText("Nova senha")).toHaveAttribute(
      "type",
      "password"
    );
  });

  it("handles 200 success (clears state and redirects), API errors and pending close guard", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onPasswordChanged = vi.fn();
    const redirectSpy = vi
      .spyOn(passwordService, "redirectToLoginWithNotice")
      .mockImplementation(() => {});

    let resolvePending!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      // 400 error
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      // non-Error rejection
      .mockRejectedValueOnce("raw-fail")
      // pending -> resolves 200 OK
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePending = resolve;
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ChangePasswordModal
        isOpen={true}
        onClose={onClose}
        onPasswordChanged={onPasswordChanged}
      />
    );

    await user.type(screen.getByLabelText("Senha atual"), "Wrong@123");
    await user.type(screen.getByLabelText("Nova senha"), "New@2026");
    await user.type(screen.getByLabelText("Confirmar nova senha"), "New@2026");

    const submitBtn = screen.getByRole("button", {
      name: /salvar nova senha/i,
    });
    await user.click(submitBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Senha atual incorreta."
    );

    await user.click(submitBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Erro inesperado ao alterar a senha."
    );

    await user.click(submitBtn);
    expect(
      screen.getByRole("button", { name: /salvando\.\.\./i })
    ).toBeDisabled();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("dialog", { name: "Alterar Senha" }));
    expect(onClose).not.toHaveBeenCalled();

    resolvePending({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ message: "Senha alterada." }),
    });

    await waitFor(() => {
      expect(onPasswordChanged).toHaveBeenCalledTimes(1);
    });
    expect(redirectSpy).toHaveBeenCalledWith("password-changed");
  });

  it("does not call onPasswordChanged or redirect when 401 returns unauthorized", async () => {
    const user = userEvent.setup();
    const onPasswordChanged = vi.fn();
    const redirectSpy = vi
      .spyOn(passwordService, "redirectToLoginWithNotice")
      .mockImplementation(() => {});
    vi.spyOn(passwordService, "requestChangePassword").mockResolvedValueOnce({
      message: "",
      unauthorized: true,
    });

    render(
      <ChangePasswordModal
        isOpen={true}
        onClose={vi.fn()}
        onPasswordChanged={onPasswordChanged}
      />
    );

    await user.type(screen.getByLabelText("Senha atual"), "Old@2026");
    await user.type(screen.getByLabelText("Nova senha"), "New@2026");
    await user.type(screen.getByLabelText("Confirmar nova senha"), "New@2026");
    await user.click(
      screen.getByRole("button", { name: /salvar nova senha/i })
    );

    await waitFor(() => {
      expect(passwordService.requestChangePassword).toHaveBeenCalledTimes(1);
    });
    expect(onPasswordChanged).not.toHaveBeenCalled();
    expect(redirectSpy).not.toHaveBeenCalled();
  });
});
