import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/admin/page";
import * as authService from "@/services/auth";

describe("app/admin/page (DashboardPage)", () => {
  let performLogoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
    performLogoutSpy = vi
      .spyOn(authService, "performLogout")
      .mockImplementation(() => {});
  });

  it("loads students and movement details, calculates today's metrics and shows top 5 recent entries", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const now = new Date();
    const todayIso = (minutesAgo: number) =>
      new Date(now.getTime() - minutesAgo * 60_000).toISOString();
    const yesterdayIso = new Date(now.getTime() - 86_400_000 * 2).toISOString();

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "https://api.ifpe.edu.br/api/v1/pessoas") {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi
            .fn()
            .mockResolvedValue([
              { matricula: "M1" },
              { matricula: "M2" },
              { matricula: "M3" },
              { matricula: "M4" },
            ]),
        });
      }
      if (url.endsWith("/M1")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            nome: "Ana Silva",
            tipo_vinculo: "ALUNO",
            movimentacoes: [
              {
                id: 1,
                tipo: "ENTRADA",
                data_hora: todayIso(1),
                operador_nome: "Porteiro João",
              },
              {
                id: 2,
                tipo: "SAIDA",
                data_hora: todayIso(2),
                operador_nome: null,
              },
              {
                id: 3,
                tipo: "ENTRADA",
                data_hora: todayIso(3),
                operador_nome: "Porteiro João",
              },
              {
                id: 4,
                tipo: "SAIDA",
                data_hora: yesterdayIso,
                operador_nome: "Porteiro Maria",
              },
            ],
          }),
        });
      }
      if (url.endsWith("/M2")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            nome: "",
            tipo_vinculo: null,
            movimentacoes: [
              {
                id: 5,
                tipo: "ENTRADA",
                data_hora: todayIso(4),
                pessoa_nome: "Fallback Nome",
              },
              {
                id: 6,
                tipo: "SAIDA",
                data_hora: todayIso(5),
              },
              {
                id: 7,
                tipo: "ENTRADA",
                data_hora: yesterdayIso,
              },
            ],
          }),
        });
      }
      if (url.endsWith("/M3")) {
        return Promise.resolve({ ok: false, status: 500 });
      }
      return Promise.reject(new Error("Falha detalhe M4"));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DashboardPage />);

    expect(
      screen.getByText("Buscando dados no servidor...")
    ).toBeInTheDocument();

    expect(await screen.findByText("Fallback Nome")).toBeInTheDocument();
    expect(screen.getByText("Desconhecido")).toBeInTheDocument();
    expect(screen.getAllByText("Ana Silva").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Estudante").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText("Catraca Automática").length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Porteiro João").length).toBeGreaterThanOrEqual(
      1
    );

    // Only top 5 movements are rendered in tbody
    const rows = document.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(5);

    // Metrics: 4 alunos, 5 movements today (3 entradas, 2 saidas)
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(consoleSpy).toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it("supports items, data and empty response envelopes plus date/time formatting fallbacks", async () => {
    const dateSpy = vi
      .spyOn(Date.prototype, "toLocaleDateString")
      .mockImplementationOnce(() => {
        throw new Error("date error");
      });
    const timeSpy = vi
      .spyOn(Date.prototype, "toLocaleTimeString")
      .mockImplementationOnce(() => {
        throw new Error("time error");
      });

    const fetchItems = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith("/pessoas")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            items: [{ matricula: "M10" }],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          nome: "Carlos",
          movimentacoes: [
            {
              id: 10,
              tipo: "ENTRADA",
              data_hora: "2026-11-26T10:00:00Z",
            },
          ],
        }),
      });
    });
    vi.stubGlobal("fetch", fetchItems);

    const view1 = render(<DashboardPage />);
    expect(await screen.findByText("Carlos")).toBeInTheDocument();
    expect(screen.getByText("2026-11-26T10:00:00Z")).toBeInTheDocument();
    expect(screen.getByText("--:--")).toBeInTheDocument();
    view1.unmount();

    dateSpy.mockRestore();
    timeSpy.mockRestore();

    // data envelope with student without movimentacoes array
    const fetchData = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith("/pessoas")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue({
            data: [{ matricula: "M20" }],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          nome: "Sem Movs",
          movimentacoes: null,
        }),
      });
    });
    vi.stubGlobal("fetch", fetchData);

    const view2 = render(<DashboardPage />);
    expect(
      await screen.findByText("Nenhuma movimentação registrada recentemente.")
    ).toBeInTheDocument();
    view2.unmount();

    // unrecognized envelope -> empty list
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ other: [] }),
      })
    );
    render(<DashboardPage />);
    expect(
      await screen.findByText("Nenhuma movimentação registrada recentemente.")
    ).toBeInTheDocument();
  });

  it("handles 401, 403, 500, non-Error rejections and unmount before completion", async () => {
    // 401
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 })
    );
    const v401 = render(<DashboardPage />);
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });
    v401.unmount();

    // 403
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 403 })
    );
    const v403 = render(<DashboardPage />);
    expect(
      await screen.findByText(
        "Permissão negada para acessar os dados do painel."
      )
    ).toBeInTheDocument();
    v403.unmount();

    // 500
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500 })
    );
    const v500 = render(<DashboardPage />);
    expect(
      await screen.findByText("Erro ao carregar alunos: 500")
    ).toBeInTheDocument();
    v500.unmount();

    // non-Error rejection
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue("raw-error"));
    const vRaw = render(<DashboardPage />);
    expect(await screen.findByText("Erro desconhecido")).toBeInTheDocument();
    vRaw.unmount();

    // Unmount while fetch pending (both resolve and reject paths)
    let resolvePending!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolvePending = resolve;
        })
      )
    );
    const vPendingOk = render(<DashboardPage />);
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
    const vPendingErr = render(<DashboardPage />);
    vPendingErr.unmount();
    rejectPending(new Error("late failure"));
    await Promise.resolve();
  });
});
