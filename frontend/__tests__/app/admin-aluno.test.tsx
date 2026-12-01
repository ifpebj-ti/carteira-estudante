import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    localStorage.setItem("token", "admin-jwt");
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
        headers: expect.objectContaining({
          Authorization: "Bearer admin-jwt",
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
});
