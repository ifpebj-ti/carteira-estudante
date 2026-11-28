import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MovimentacoesPage from "@/app/admin/movimentacoes/page";
import * as authService from "@/services/auth";

describe("app/admin/movimentacoes/page (MovimentacoesPage)", () => {
  let performLogoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
    performLogoutSpy = vi
      .spyOn(authService, "performLogout")
      .mockImplementation(() => {});
  });

  it("loads movements, filters by name/matricula/type and paginates across pages", async () => {
    const user = userEvent.setup();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const now = new Date();
    const todayIso = (minutesAgo: number) =>
      new Date(now.getTime() - minutesAgo * 60_000).toISOString();
    const oldIso = new Date(now.getTime() - 86_400_000 * 3).toISOString();

    const movsM1 = Array.from({ length: 11 }, (_, idx) => ({
      id: idx + 1,
      tipo: idx % 2 === 0 ? "ENTRADA" : "SAIDA",
      local_acesso: idx === 0 ? "PORTARIA" : null,
      operador_nome: idx === 0 ? "Porteiro Lucas" : null,
      data_hora: idx < 3 ? todayIso(idx + 1) : oldIso,
    }));

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "https://api.ifpe.edu.br/api/v1/pessoas") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi
            .fn()
            .mockResolvedValue([
              { matricula: "2024001" },
              { matricula: "2024002" },
              { matricula: "2024003" },
              { matricula: "2024004" },
            ]),
        });
      }
      if (url.endsWith("/2024001")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            nome: "Maria Clara",
            matricula: "2024001",
            tipo_vinculo: "ALUNO",
            movimentacoes: movsM1,
          }),
        });
      }
      if (url.endsWith("/2024002")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            nome: "João Pedro",
            matricula: "2024002",
            tipo_vinculo: null,
            movimentacoes: [
              {
                id: 99,
                tipo: "SAIDA",
                local_acesso: "PORTARIA",
                operador_nome: "Porteiro Ana",
                data_hora: todayIso(0),
              },
            ],
          }),
        });
      }
      if (url.endsWith("/2024003")) {
        return Promise.resolve({ ok: false, status: 404 });
      }
      return Promise.reject(new Error("Falha detalhe"));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MovimentacoesPage />);
    expect(
      screen.getByText("Buscando dados no servidor...")
    ).toBeInTheDocument();

    expect(await screen.findByText("João Pedro")).toBeInTheDocument();
    expect(screen.getByText("Porteiro Ana")).toBeInTheDocument();
    expect(screen.getByText("Porteiro Lucas")).toBeInTheDocument();
    expect(
      screen.getAllByText("Catraca Automática").length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Estudante").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Página 1 de 2")).toBeInTheDocument();

    // Navigate to page 2 and back to page 1
    await user.click(screen.getByRole("button", { name: "Próximo" }));
    expect(screen.getByText("Página 2 de 2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Anterior" }));
    expect(screen.getByText("Página 1 de 2")).toBeInTheDocument();

    // Filter by type: Entrada
    const selectTipo = screen.getByRole("combobox");
    await user.selectOptions(selectTipo, "Entrada");
    expect(screen.queryByText("João Pedro")).not.toBeInTheDocument();

    // Filter by type: Saída
    await user.selectOptions(selectTipo, "Saída");
    expect(screen.getByText("João Pedro")).toBeInTheDocument();

    // Filter back to Todos
    await user.selectOptions(selectTipo, "Todos");

    // Filter by nome
    const inputNome = screen.getByPlaceholderText("Buscar por nome...");
    await user.type(inputNome, "João");
    expect(screen.getByText("João Pedro")).toBeInTheDocument();
    expect(screen.queryByText("Maria Clara")).not.toBeInTheDocument();
    await user.clear(inputNome);

    // Filter by matrícula
    const inputMatricula = screen.getByPlaceholderText("Nº Matrícula ou SIAPE");
    await user.type(inputMatricula, "2024001");
    expect(screen.getAllByText("Maria Clara").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("João Pedro")).not.toBeInTheDocument();

    // Empty filter state
    await user.type(inputNome, "Inexistente");
    expect(
      screen.getByText(
        "Nenhuma movimentação encontrada com os filtros selecionados."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Página 1 de 1")).toBeInTheDocument();
    expect(consoleSpy).toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it("supports items, data and empty envelopes plus date/time formatting catch fallbacks", async () => {
    const dateSpy = vi
      .spyOn(Date.prototype, "toLocaleDateString")
      .mockImplementationOnce(() => {
        throw new Error("date fail");
      });
    const timeSpy = vi
      .spyOn(Date.prototype, "toLocaleTimeString")
      .mockImplementationOnce(() => {
        throw new Error("time fail");
      });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.endsWith("/pessoas")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({ items: [{ matricula: "M1" }] }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            nome: "Pedro",
            matricula: "M1",
            movimentacoes: [
              { id: 1, tipo: "ENTRADA", data_hora: "2026-11-26T10:00:00Z" },
            ],
          }),
        });
      })
    );

    const view1 = render(<MovimentacoesPage />);
    expect(await screen.findByText("Pedro")).toBeInTheDocument();
    expect(screen.getByText("2026-11-26T10:00:00Z")).toBeInTheDocument();
    expect(screen.getByText("--:--")).toBeInTheDocument();
    view1.unmount();

    dateSpy.mockRestore();
    timeSpy.mockRestore();

    // data envelope without movimentacoes array
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.endsWith("/pessoas")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: vi.fn().mockResolvedValue({ data: [{ matricula: "M2" }] }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            nome: "Sem Mov",
            matricula: "M2",
          }),
        });
      })
    );
    const view2 = render(<MovimentacoesPage />);
    expect(
      await screen.findByText(
        "Nenhuma movimentação encontrada com os filtros selecionados."
      )
    ).toBeInTheDocument();
    view2.unmount();

    // unrecognized envelope
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ unexpected: true }),
      })
    );
    render(<MovimentacoesPage />);
    expect(
      await screen.findByText(
        "Nenhuma movimentação encontrada com os filtros selecionados."
      )
    ).toBeInTheDocument();
  });

  it("handles 401, 403, 500, non-Error rejection and unmount before completion", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 })
    );
    const v401 = render(<MovimentacoesPage />);
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });
    v401.unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 403 })
    );
    const v403 = render(<MovimentacoesPage />);
    expect(
      await screen.findByText(
        "Permissão negada para acessar a auditoria de movimentações."
      )
    ).toBeInTheDocument();
    v403.unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500 })
    );
    const v500 = render(<MovimentacoesPage />);
    expect(
      await screen.findByText("Erro ao carregar alunos: 500")
    ).toBeInTheDocument();
    v500.unmount();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue("raw-error"));
    const vRaw = render(<MovimentacoesPage />);
    expect(await screen.findByText("Erro desconhecido")).toBeInTheDocument();
    vRaw.unmount();

    let resolvePending!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolvePending = resolve;
        })
      )
    );
    const vPendingOk = render(<MovimentacoesPage />);
    vPendingOk.unmount();
    resolvePending({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue([]),
    });

    let rejectPending!: (reason?: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((_resolve, reject) => {
          rejectPending = reject;
        })
      )
    );
    const vPendingErr = render(<MovimentacoesPage />);
    vPendingErr.unmount();
    rejectPending(new Error("late"));
    await Promise.resolve();
  });
});
