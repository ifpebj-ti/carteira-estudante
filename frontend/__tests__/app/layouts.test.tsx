import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminLayout from "@/app/admin/layout";
import MobileLayout from "@/app/mobile/layout";
import * as passwordService from "@/services/password";

let mockPathname = "/admin";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

describe("app/admin/layout and app/mobile/layout", () => {
  beforeEach(() => {
    mockPathname = "/admin";
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
  });

  it("renders MobileLayout header, children and logout link to backend", () => {
    render(
      <MobileLayout>
        <div>Conteúdo Mobile</div>
      </MobileLayout>
    );

    expect(screen.getByText("Carteira Estudantil")).toBeInTheDocument();
    expect(screen.getByText("Conteúdo Mobile")).toBeInTheDocument();

    const logoutLink = screen.getByTitle("Sair da conta");
    expect(logoutLink).toHaveAttribute(
      "href",
      "https://api.ifpe.edu.br/api/v1/auth/logout"
    );
  });

  it("renders AdminLayout titles across routes, toggles mobile menu, handles logout and fetches profile", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ email: "admin@ifpe.edu.br" }),
      })
    );

    const view = render(
      <AdminLayout>
        <div>Conteúdo Admin</div>
      </AdminLayout>
    );

    expect(await screen.findByText("admin@ifpe.edu.br")).toBeInTheDocument();
    expect(screen.getByText("Conteúdo Admin")).toBeInTheDocument();

    // Open mobile menu, close via backdrop, reopen, close via X button
    const buttons = screen.getAllByRole("button");
    const closeBtn = buttons[0];
    const openBtn = buttons[1];

    await user.click(openBtn);
    const backdrop = document.querySelector(".fixed.inset-0");
    expect(backdrop).not.toBeNull();
    await user.click(backdrop!);
    expect(document.querySelector(".fixed.inset-0")).toBeNull();

    await user.click(openBtn);
    await user.click(closeBtn);
    expect(document.querySelector(".fixed.inset-0")).toBeNull();

    // Logout link points to backend endpoint
    const logoutLink = screen.getByRole("link", { name: /sair da conta/i });
    expect(logoutLink).toHaveAttribute(
      "href",
      "https://api.ifpe.edu.br/api/v1/auth/logout"
    );
    view.unmount();

    // Test route titles and error/fallback email states
    const routes: Array<{
      path: string;
      title: string;
      expectedEmail: string;
      fetchImpl: () => Promise<unknown>;
    }> = [
      {
        path: "/admin/alunos",
        title: "Gestão de Alunos",
        expectedEmail: "Usuário Desconhecido",
        fetchImpl: () =>
          Promise.resolve({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({}),
          }),
      },
      {
        path: "/admin/movimentacoes",
        title: "Movimentações",
        expectedEmail: "Sessão Inválida",
        fetchImpl: () => Promise.resolve({ ok: false, status: 401 }),
      },
      {
        path: "/admin/outra-rota",
        title: "Administração",
        expectedEmail: "Erro de conexão",
        fetchImpl: () => Promise.reject(new Error("offline")),
      },
    ];

    for (const r of routes) {
      mockPathname = r.path;
      vi.stubGlobal("fetch", vi.fn().mockImplementation(r.fetchImpl));
      const v = render(
        <AdminLayout>
          <span>Child</span>
        </AdminLayout>
      );
      expect(screen.getAllByText(r.title).length).toBeGreaterThanOrEqual(1);
      expect(await screen.findByText(r.expectedEmail)).toBeInTheDocument();
      expect(screen.queryByText("Carregando...")).not.toBeInTheDocument();
      v.unmount();
    }

    // Unmount before profile fetch settles (ok, !ok, and rejected)
    let resolveLate!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveLate = resolve;
        })
      )
    );
    const vLate = render(
      <AdminLayout>
        <span>Late</span>
      </AdminLayout>
    );
    vLate.unmount();
    resolveLate({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ email: "late@ifpe.edu.br" }),
    });

    let resolveLate401!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveLate401 = resolve;
        })
      )
    );
    const vLate401 = render(
      <AdminLayout>
        <span>Late 401</span>
      </AdminLayout>
    );
    vLate401.unmount();
    resolveLate401({ ok: false, status: 401 });

    let rejectLate!: (reason?: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((_resolve, reject) => {
          rejectLate = reject;
        })
      )
    );
    const vLateErr = render(
      <AdminLayout>
        <span>Late Err</span>
      </AdminLayout>
    );
    vLateErr.unmount();
    rejectLate(new Error("late offline"));
    await Promise.resolve();
  });

  it("opens, closes and submits ChangePasswordModal in MobileLayout and AdminLayout", async () => {
    const user = userEvent.setup();
    vi.spyOn(passwordService, "redirectToLoginWithNotice").mockImplementation(
      () => {}
    );
    vi.spyOn(passwordService, "requestChangePassword").mockResolvedValue({
      message: "Senha alterada.",
    });

    const mobileView = render(
      <MobileLayout>
        <div>Mobile</div>
      </MobileLayout>
    );

    await user.click(screen.getByRole("button", { name: /alterar senha/i }));
    expect(
      screen.getByRole("dialog", { name: "Alterar Senha" })
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Fechar janela de alteração de senha",
      })
    );
    expect(
      screen.queryByRole("dialog", { name: "Alterar Senha" })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /alterar senha/i }));
    await user.type(screen.getByLabelText("Senha atual"), "Old@2026");
    await user.type(screen.getByLabelText("Nova senha"), "New@2026");
    await user.type(screen.getByLabelText("Confirmar nova senha"), "New@2026");
    await user.click(
      screen.getByRole("button", { name: /salvar nova senha/i })
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Alterar Senha" })
      ).not.toBeInTheDocument();
    });
    mobileView.unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ email: "admin@ifpe.edu.br" }),
      })
    );

    const adminView = render(
      <AdminLayout>
        <div>Admin</div>
      </AdminLayout>
    );
    expect(await screen.findByText("admin@ifpe.edu.br")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /alterar senha/i }));
    await user.click(
      screen.getByRole("button", {
        name: "Fechar janela de alteração de senha",
      })
    );
    expect(
      screen.queryByRole("dialog", { name: "Alterar Senha" })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /alterar senha/i }));
    await user.type(screen.getByLabelText("Senha atual"), "Old@2026");
    await user.type(screen.getByLabelText("Nova senha"), "New@2026");
    await user.type(screen.getByLabelText("Confirmar nova senha"), "New@2026");
    await user.click(
      screen.getByRole("button", { name: /salvar nova senha/i })
    );
    await waitFor(() => {
      expect(screen.queryByText("admin@ifpe.edu.br")).not.toBeInTheDocument();
    });
    adminView.unmount();
  });
});
