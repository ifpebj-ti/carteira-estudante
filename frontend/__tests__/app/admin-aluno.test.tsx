import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AlunoDetailsPage from "@/app/admin/aluno/[id]/page";
import * as authService from "@/services/auth";

let mockParams: { id?: string } = { id: "20241EWBJ0099" };

vi.mock("next/navigation", () => ({
  useParams: () => mockParams,
}));

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} />
  ),
}));

vi.mock("qrcode.react", () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <svg data-testid="admin-qr-code" data-value={value} />
  ),
}));

describe("app/admin/aluno/[id]/page", () => {
  let performLogoutSpy: ReturnType<typeof vi.spyOn>;
  const originalLocation = window.location;

  beforeEach(() => {
    mockParams = { id: "20241EWBJ0099" };
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
    performLogoutSpy = vi
      .spyOn(authService, "performLogout")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("renders student details, formatted CPF, movements and resolved photo from backend", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({
        id: 1,
        matricula: "20241EWBJ0099",
        nome: "Maria Clara",
        cpf: "12345678901",
        curso: "Engenharia de Software",
        modalidade: "Presencial",
        status_matricula: "Ativo",
        email: "maria@discente.ifpe.edu.br",
        foto_url: "/static/photos/maria.jpg",
        qr_code_hash: "qr-hash-maria",
        status: true,
        movimentacoes: [
          {
            id: 1,
            tipo: "ENTRADA",
            data_hora: "2026-11-26T08:30:00Z",
            operador_nome: "Porteiro João",
          },
          {
            id: 2,
            tipo: "SAIDA",
            data_hora: "2026-11-26T12:00:00Z",
            operador_nome: "",
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<AlunoDetailsPage />);

    expect(
      await screen.findByRole("heading", { name: "Maria Clara" })
    ).toBeInTheDocument();
    expect(screen.getByText("123.456.789-01")).toBeInTheDocument();
    expect(screen.getByText("Ativo / Liberado")).toBeInTheDocument();
    expect(screen.getByText("Sincronizado")).toBeInTheDocument();
    expect(screen.getByText("Digital Ativa")).toBeInTheDocument();
    expect(
      screen.getByText("Engenharia de Software (Presencial)")
    ).toBeInTheDocument();
    expect(screen.getByText("Entrada")).toBeInTheDocument();
    expect(screen.getByText("Saída")).toBeInTheDocument();
    expect(screen.getByText("Porteiro João")).toBeInTheDocument();
    expect(screen.getByText("Catraca Automática")).toBeInTheDocument();
    expect(screen.getByTestId("admin-qr-code")).toHaveAttribute(
      "data-value",
      "qr-hash-maria"
    );

    const images = screen.getAllByRole("img", { name: "Maria Clara" });
    expect(images[0]).toHaveAttribute(
      "src",
      "https://api.ifpe.edu.br/static/photos/maria.jpg"
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.ifpe.edu.br/api/v1/pessoas/20241EWBJ0099",
      expect.objectContaining({
        credentials: "include",
        headers: expect.objectContaining({
          Accept: "application/json",
        }),
      })
    );
  });

  it("renders inactive student fallbacks, short/missing CPF and empty movements", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          id: 2,
          matricula: "",
          nome: "Carlos Inativo",
          cpf: "12345",
          status: false,
          movimentacoes: [],
        }),
      })
    );

    const view1 = render(<AlunoDetailsPage />);
    expect(
      await screen.findByRole("heading", { name: "Carlos Inativo" })
    ).toBeInTheDocument();
    expect(screen.getByText("12345")).toBeInTheDocument();
    expect(screen.getByText("Inativo / Suspenso")).toBeInTheDocument();
    expect(screen.getByText("Bloqueado")).toBeInTheDocument();
    expect(screen.getByText("Inativa")).toBeInTheDocument();
    expect(screen.getByText("Inativo")).toBeInTheDocument();
    expect(screen.getByText("Curso não informado")).toBeInTheDocument();
    expect(
      screen.getByText("Nenhuma movimentação registrada para este aluno.")
    ).toBeInTheDocument();
    expect(screen.getByTestId("admin-qr-code")).toHaveAttribute(
      "data-value",
      "sem-hash"
    );
    view1.unmount();

    // Active status without status_matricula and missing CPF
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          id: 3,
          matricula: "20241EWBJ0003",
          nome: "Joana Sem CPF",
          status: true,
        }),
      })
    );
    render(<AlunoDetailsPage />);
    expect(
      await screen.findByRole("heading", { name: "Joana Sem CPF" })
    ).toBeInTheDocument();
    expect(screen.getAllByText("--").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId("admin-qr-code")).toHaveAttribute(
      "data-value",
      "20241EWBJ0003"
    );
  });

  it("handles missing params, 401 logout, 403 error with reload, empty error message, null response and unmount", async () => {
    // Missing matricula -> stays loading and never calls fetch
    mockParams = {};
    const unusedFetch = vi.fn();
    vi.stubGlobal("fetch", unusedFetch);
    const viewNoParam = render(<AlunoDetailsPage />);
    expect(
      screen.getByText("Carregando dados do estudante...")
    ).toBeInTheDocument();
    expect(unusedFetch).not.toHaveBeenCalled();
    viewNoParam.unmount();

    mockParams = { id: "20241EWBJ0099" };

    // 401
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 })
    );
    const view401 = render(<AlunoDetailsPage />);
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });
    view401.unmount();

    // 403 + reload click
    const reloadMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, reload: reloadMock },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 403 })
    );
    const view403 = render(<AlunoDetailsPage />);
    expect(
      await screen.findByText("Erro ao carregar perfil")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Erro na requisição ao backend: status 403")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar Novamente" }));
    expect(reloadMock).toHaveBeenCalledTimes(1);
    view403.unmount();

    // Error without message -> fallback error text
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("")));
    const viewEmptyErr = render(<AlunoDetailsPage />);
    expect(
      await screen.findByText("Erro ao carregar os dados do aluno no servidor.")
    ).toBeInTheDocument();
    viewEmptyErr.unmount();

    // Null payload -> !aluno fallback
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue(null),
      })
    );
    const viewNull = render(<AlunoDetailsPage />);
    expect(
      await screen.findByText(
        "Não foi possível carregar os dados. Verifique se a API está online ou se a matrícula informada existe."
      )
    ).toBeInTheDocument();
    viewNull.unmount();

    // Unmount before resolve and reject
    let resolvePending!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolvePending = resolve;
        })
      )
    );
    const vOk = render(<AlunoDetailsPage />);
    vOk.unmount();
    resolvePending({
      ok: true,
      status: 200,
      json: vi
        .fn()
        .mockResolvedValue({ id: 1, matricula: "1", nome: "X", status: true }),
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
    const vErr = render(<AlunoDetailsPage />);
    vErr.unmount();
    rejectPending(new Error("late"));
    await Promise.resolve();
  });

  it("loads printed QR on mount, prints/downloads via GET /{matricula}/printed-qr and reissues via POST /{matricula}/reissue-card", async () => {
    const baseStudent = {
      id: 1,
      matricula: "20241EWBJ0099",
      nome: "Maria Clara",
      cpf: "12345678901",
      tipo_vinculo: "ALUNO",
      curso: "Engenharia de Software",
      card_version: 1,
      status: true,
      movimentacoes: [],
    };

    const fetchMock = vi
      .fn()
      // 1. initial student load
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue(baseStudent),
      })
      // 2. initial printed-qr preload
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          matricula: "20241EWBJ0099",
          card_version: 1,
          qr_token: "printed-qr-v1",
          qr_type: "printed",
        }),
      })
      // 3. Baixar Carteira -> GET /printed-qr
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          matricula: "20241EWBJ0099",
          card_version: 1,
          qr_token: "printed-qr-v1",
          qr_type: "printed",
        }),
      })
      // 4. Reemitir Via -> POST /reissue-card
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          matricula: "20241EWBJ0099",
          card_version: 2,
          qr_token: "printed-qr-v2",
          qr_type: "printed",
        }),
      })
      // 5. Imprimir Carteira -> GET /printed-qr
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          matricula: "20241EWBJ0099",
          card_version: 2,
          qr_token: "printed-qr-v2",
          qr_type: "printed",
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
    const cancelRafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});

    render(<AlunoDetailsPage />);

    expect(await screen.findByTestId("card-version-badge")).toHaveTextContent(
      "Via 1"
    );
    expect(screen.getByTestId("admin-qr-code")).toHaveAttribute(
      "data-value",
      "printed-qr-v1"
    );

    // Baixar Carteira
    fireEvent.click(screen.getByRole("button", { name: /baixar carteira/i }));

    const pdfSheet1 = await screen.findByTestId("admin-printed-card-pdf");
    expect(within(pdfSheet1).getByText("Via 1")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "https://api.ifpe.edu.br/api/v1/pessoas/20241EWBJ0099/printed-qr",
      expect.objectContaining({ method: "GET", credentials: "include" })
    );
    expect(printSpy).toHaveBeenCalledTimes(1);

    fireEvent(window, new Event("afterprint"));
    await waitFor(() => {
      expect(
        screen.queryByTestId("admin-printed-card-pdf")
      ).not.toBeInTheDocument();
    });

    // Reemitir Via -> cancelar e depois confirmar
    fireEvent.click(screen.getByRole("button", { name: /reemitir via/i }));
    fireEvent.click(screen.getByRole("button", { name: /cancelar/i }));
    expect(
      screen.queryByRole("button", { name: /confirmar reemissão/i })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /reemitir via/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /confirmar reemissão/i })
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Nova via emitida com sucesso (Via 2). O QR Code impresso anterior foi invalidado."
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      "https://api.ifpe.edu.br/api/v1/pessoas/20241EWBJ0099/reissue-card",
      expect.objectContaining({ method: "POST", credentials: "include" })
    );
    expect(screen.getByTestId("card-version-badge")).toHaveTextContent("Via 2");
    expect(screen.getByTestId("admin-qr-code")).toHaveAttribute(
      "data-value",
      "printed-qr-v2"
    );

    // Imprimir Carteira no cabeçalho
    fireEvent.click(screen.getByRole("button", { name: /imprimir carteira/i }));
    const pdfSheet2 = await screen.findByTestId("admin-printed-card-pdf");
    expect(within(pdfSheet2).getByText("Via 2")).toBeInTheDocument();
    expect(printSpy).toHaveBeenCalledTimes(2);

    rafSpy.mockRestore();
    cancelRafSpy.mockRestore();
    printSpy.mockRestore();
  });

  it("handles preload network failure and error paths during print and reissue", async () => {
    const fetchMock = vi
      .fn()
      // 1. student load
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          id: 9,
          matricula: "20241EWBJ0088",
          nome: "Pedro Teste",
          status: true,
          movimentacoes: [],
        }),
      })
      // 2. preload printed-qr fails silently
      .mockRejectedValueOnce(new Error("preload error"))
      // 3. Baixar Carteira -> 403
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      // 4. Imprimir Carteira -> non-Error rejection
      .mockRejectedValueOnce("raw-print-error")
      // 5. Reemitir Via -> 404
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      // 6. Reemitir Via -> non-Error rejection
      .mockRejectedValueOnce("raw-reissue-error")
      // 7. Reemitir Via -> 401 logout
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
      })
      // 8. Imprimir Carteira -> 401 logout
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<AlunoDetailsPage />);
    expect(
      await screen.findByRole("heading", { name: "Pedro Teste" })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /baixar carteira/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sem permissão de administrador para emitir esta carteira."
    );

    fireEvent.click(screen.getByRole("button", { name: /imprimir carteira/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Erro inesperado ao preparar impressão da carteira."
    );

    fireEvent.click(screen.getByRole("button", { name: /reemitir via/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /confirmar reemissão/i })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Estudante não encontrado para reemissão de via."
    );

    fireEvent.click(
      screen.getByRole("button", { name: /confirmar reemissão/i })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Erro inesperado ao reemitir a via da carteira."
    );

    fireEvent.click(
      screen.getByRole("button", { name: /confirmar reemissão/i })
    );
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /imprimir carteira/i }));
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(2);
    });
  });
});
