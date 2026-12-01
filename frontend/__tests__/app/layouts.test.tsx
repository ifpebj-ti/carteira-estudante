import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminLayout from "@/app/admin/layout";
import MobileLayout from "@/app/mobile/layout";

let mockPathname = "/admin";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

describe("app/admin/layout and app/mobile/layout", () => {
  beforeEach(() => {
    mockPathname = "/admin";
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
  });

  it("renders MobileLayout header, children and clears localStorage token on logout click", async () => {
    const user = userEvent.setup();
    localStorage.setItem("token", "legacy-token");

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
    logoutLink.addEventListener("click", (e) => e.preventDefault());
    await user.click(logoutLink);
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("renders AdminLayout titles across routes, toggles mobile menu, handles logout and fetches profile", async () => {
    const user = userEvent.setup();
    localStorage.setItem("token", "admin-token");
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

    // Logout clears token
    const logoutLink = screen.getByRole("link", { name: /sair da conta/i });
    logoutLink.addEventListener("click", (e) => e.preventDefault());
    await user.click(logoutLink);
    expect(localStorage.getItem("token")).toBeNull();
    view.unmount();

    // Test route titles and error/fallback email states
    const routes: Array<{
      path: string;
      title: string;
      fetchImpl: () => Promise<unknown>;
    }> = [
      {
        path: "/admin/alunos",
        title: "Gestão de Alunos",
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
        fetchImpl: () => Promise.resolve({ ok: false, status: 401 }),
      },
      {
        path: "/admin/relatorios",
        title: "Relatórios",
        fetchImpl: () => Promise.reject(new Error("offline")),
      },
      {
        path: "/admin/configuracoes",
        title: "Configurações",
        fetchImpl: () =>
          Promise.resolve({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({ email: "cfg@ifpe.edu.br" }),
          }),
      },
      {
        path: "/admin/outra-rota",
        title: "Administração",
        fetchImpl: () =>
          Promise.resolve({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({ email: "outro@ifpe.edu.br" }),
          }),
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
      await waitFor(() => {
        expect(screen.queryByText("Carregando...")).not.toBeInTheDocument();
      });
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
});
