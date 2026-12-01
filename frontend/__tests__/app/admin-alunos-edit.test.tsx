import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ListaAlunosPage from "@/app/admin/alunos/page";
import EditStudentPage from "@/app/admin/editar/[id]/page";
import * as authService from "@/services/auth";

const pushMock = vi.fn();
let mockParams: { id?: string } = { id: "20241EWBJ0099" };

vi.mock("next/navigation", () => ({
  useParams: () => mockParams,
  useRouter: () => ({
    push: pushMock,
  }),
}));

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} />
  ),
}));

describe("app/admin/alunos and app/admin/editar/[id]", () => {
  let performLogoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockParams = { id: "20241EWBJ0099" };
    pushMock.mockReset();
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
    performLogoutSpy = vi
      .spyOn(authService, "performLogout")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("filters ALUNO records, paginates and handles 401/403/500/non-Error in ListaAlunosPage", async () => {
    const user = userEvent.setup();
    localStorage.setItem("token", "admin-token");
    const alunosList = Array.from({ length: 12 }, (_, idx) => ({
      id: idx + 1,
      matricula: `20241EWBJ${String(idx + 1).padStart(4, "0")}`,
      nome: idx === 0 ? "Maria Clara" : `Aluno ${idx + 1}`,
      cpf: "12345678901",
      tipo_vinculo: "ALUNO",
      curso: idx === 0 ? "ADS" : undefined,
      status_matricula:
        idx === 0
          ? "Ativo"
          : idx === 1
            ? "Evadido"
            : idx === 2
              ? "Trancado"
              : undefined,
      status: true,
    }));

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue([
        ...alunosList,
        {
          id: 99,
          matricula: "SIAPE001",
          nome: "Prof. Carlos",
          cpf: "99999999999",
          tipo_vinculo: "PROFESSOR",
          status: true,
        },
      ]),
    });
    vi.stubGlobal("fetch", fetchMock);

    const view = render(<ListaAlunosPage />);
    expect(await screen.findByText("Maria Clara")).toBeInTheDocument();
    expect(screen.queryByText("Prof. Carlos")).not.toBeInTheDocument();
    expect(screen.getByText("Página 1 de 2")).toBeInTheDocument();
    expect(screen.getAllByText("Não informado").length).toBeGreaterThanOrEqual(
      1
    );

    // Pagination forward & backward
    await user.click(screen.getByRole("button", { name: "Próximo" }));
    expect(screen.getByText("Página 2 de 2")).toBeInTheDocument();
    expect(screen.getByText("Aluno 11")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Anterior" }));
    expect(screen.getByText("Página 1 de 2")).toBeInTheDocument();

    // Search by matricula
    const searchInput = screen.getByPlaceholderText(
      "Pesquisar por nome ou matrícula..."
    );
    await user.type(searchInput, "20241EWBJ0012");
    expect(screen.getByText("Aluno 12")).toBeInTheDocument();
    expect(screen.queryByText("Maria Clara")).not.toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, "Inexistente");
    expect(screen.getByText("Nenhum aluno encontrado.")).toBeInTheDocument();
    view.unmount();
    localStorage.clear();

    // 401
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 })
    );
    const view401 = render(<ListaAlunosPage />);
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });
    view401.unmount();

    // 403
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 403 })
    );
    const view403 = render(<ListaAlunosPage />);
    expect(
      await screen.findByText(
        "Permissão negada para consultar a listagem cadastral."
      )
    ).toBeInTheDocument();
    view403.unmount();

    // 500
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500 })
    );
    const view500 = render(<ListaAlunosPage />);
    expect(
      await screen.findByText("Erro ao carregar dados: 500")
    ).toBeInTheDocument();
    view500.unmount();

    // Non-Error rejection
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue("raw-fail"));
    const viewRaw = render(<ListaAlunosPage />);
    expect(await screen.findByText("Erro desconhecido")).toBeInTheDocument();
    viewRaw.unmount();

    // Unmount before settle (resolve & reject)
    let resolveLate!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveLate = resolve;
        })
      )
    );
    const vPendingOk = render(<ListaAlunosPage />);
    vPendingOk.unmount();
    resolveLate({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue([]),
    });

    let rejectLate!: (reason?: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((_resolve, reject) => {
          rejectLate = reject;
        })
      )
    );
    const vPendingErr = render(<ListaAlunosPage />);
    vPendingErr.unmount();
    rejectLate(new Error("late"));
    await Promise.resolve();
  });

  it("imports CSV via top-right button, refreshes list in background and handles validation/API errors", async () => {
    const user = userEvent.setup();
    localStorage.setItem("token", "admin-token");

    let resolveUpload!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      // 1) Initial load
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue([
          {
            id: 1,
            matricula: "20241EWBJ0001",
            nome: "Maria Clara",
            cpf: "12345678901",
            tipo_vinculo: "ALUNO",
            status: true,
          },
        ]),
      })
      // 2) Pending upload #1
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveUpload = resolve;
        })
      )
      // 3) Upload #2: 202 without message field -> fallback message
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: vi.fn().mockRejectedValue(new Error("no json")),
      })
      // 4) Silent background refresh that fails (should keep page intact)
      .mockResolvedValueOnce({ ok: false, status: 500 })
      // 5) Upload #3: 400 string detail
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: vi
          .fn()
          .mockResolvedValue({ detail: "Formato de arquivo inválido." }),
      })
      // 6) Upload #4: 422 array detail
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: vi.fn().mockResolvedValue({
          detail: ["Linha 1 inválida", { msg: "CPF inválido." }, {}],
        }),
      })
      // 7) Upload #5: 403 without detail
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: vi.fn().mockResolvedValue({}),
      })
      // 8) Upload #6: 500 unparseable JSON
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: vi.fn().mockRejectedValue(new Error("bad json")),
      })
      // 9) Upload #7: non-Error rejection
      .mockRejectedValueOnce("raw-upload-failure")
      // 10) Upload #8: 401 -> performLogout
      .mockResolvedValueOnce({ ok: false, status: 401 });

    vi.stubGlobal("fetch", fetchMock);

    render(<ListaAlunosPage />);
    expect(await screen.findByText("Maria Clara")).toBeInTheDocument();

    const importButton = screen.getByRole("button", { name: /importar csv/i });
    const fileInput = screen.getByLabelText(
      "Selecionar arquivo CSV de alunos"
    ) as HTMLInputElement;
    const clickSpy = vi.spyOn(fileInput, "click").mockImplementation(() => {});

    await user.click(importButton);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();

    // Empty change event -> no-op
    fireEvent.change(fileInput, { target: { files: [] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Invalid extension
    const txtFile = new File(["matricula,nome"], "alunos.txt", {
      type: "text/plain",
    });
    fireEvent.change(fileInput, { target: { files: [txtFile] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Formato inválido. Selecione um arquivo .csv."
    );
    await user.click(
      screen.getByRole("button", { name: "Fechar notificação" })
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Empty CSV file
    const emptyCsv = new File([], "vazio.csv", { type: "text/csv" });
    fireEvent.change(fileInput, { target: { files: [emptyCsv] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O arquivo CSV selecionado está vazio."
    );

    // Valid CSV upload #1 (loading state + 202 with message)
    const validCsv = new File(
      ["matricula,nome,cpf,tipo_vinculo\n20261BJ0001,João,12345678901,ALUNO\n"],
      "alunos.csv",
      { type: "text/csv" }
    );
    vi.useFakeTimers();
    fireEvent.change(fileInput, { target: { files: [validCsv] } });

    const importingBtn = screen.getByRole("button", {
      name: /importando\.\.\./i,
    });
    expect(importingBtn).toBeDisabled();
    fireEvent.click(importingBtn);

    await act(async () => {
      resolveUpload({
        ok: true,
        status: 202,
        json: vi.fn().mockResolvedValue({
          message: "Upload recebido e processamento iniciado em background",
        }),
      });
      await Promise.resolve();
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Upload recebido e processamento iniciado em background"
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.ifpe.edu.br/api/v1/pessoas/upload",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        headers: expect.objectContaining({
          Accept: "application/json",
          Authorization: "Bearer admin-token",
        }),
        body: expect.any(FormData),
      })
    );
    const uploadedFormData = fetchMock.mock.calls[1][1].body as FormData;
    expect(uploadedFormData.get("file")).toBe(validCsv);

    // Upload #2 while timer #1 is still pending -> clears previous timer & triggers silent refresh
    localStorage.clear();
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [validCsv] } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Upload recebido e processamento iniciado em background."
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(screen.getByText("Maria Clara")).toBeInTheDocument();
    vi.useRealTimers();

    // Error variants
    fireEvent.change(fileInput, { target: { files: [validCsv] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Formato de arquivo inválido."
    );

    fireEvent.change(fileInput, { target: { files: [validCsv] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Linha 1 inválida CPF inválido. Dados inválidos."
    );

    fireEvent.change(fileInput, { target: { files: [validCsv] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Permissão negada para importar alunos."
    );

    fireEvent.change(fileInput, { target: { files: [validCsv] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Erro ao importar arquivo CSV (500)."
    );

    fireEvent.change(fileInput, { target: { files: [validCsv] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Erro inesperado ao enviar o arquivo CSV."
    );

    fireEvent.change(fileInput, { target: { files: [validCsv] } });
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("clears CSV refresh timer and ignores late upload responses after unmount", async () => {
    let resolveLateUpload!: (value: unknown) => void;
    let rejectLateUpload!: (reason?: unknown) => void;
    const validCsv = new File(["matricula,nome,cpf,tipo_vinculo\n"], "a.csv", {
      type: "text/csv",
    });

    // 1) Unmount with pending refresh timer
    const fetchTimerMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue([]),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: vi.fn().mockResolvedValue({ message: "ok" }),
      });
    vi.stubGlobal("fetch", fetchTimerMock);

    const vTimer = render(<ListaAlunosPage />);
    const inputTimer = await screen.findByLabelText(
      "Selecionar arquivo CSV de alunos"
    );
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.change(inputTimer, { target: { files: [validCsv] } });
      await Promise.resolve();
      await Promise.resolve();
    });
    vTimer.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(fetchTimerMock).toHaveBeenCalledTimes(2);
    vi.useRealTimers();

    // 1b) Successful background refresh updates student list, and 401 refresh calls performLogout
    const fetchRefreshMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue([]),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: vi.fn().mockResolvedValue({ message: "ok" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue([
          {
            id: 2,
            matricula: "20261BJ0002",
            nome: "Novo Aluno CSV",
            cpf: "12345678901",
            tipo_vinculo: "ALUNO",
            status: true,
          },
        ]),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: vi.fn().mockResolvedValue({ message: "ok2" }),
      })
      .mockResolvedValueOnce({ ok: false, status: 401 });
    vi.stubGlobal("fetch", fetchRefreshMock);

    const vRefresh = render(<ListaAlunosPage />);
    const inputRefresh = await screen.findByLabelText(
      "Selecionar arquivo CSV de alunos"
    );
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.change(inputRefresh, { target: { files: [validCsv] } });
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(screen.getByText("Novo Aluno CSV")).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(inputRefresh, { target: { files: [validCsv] } });
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    vRefresh.unmount();
    vi.useRealTimers();

    // 2) Unmount while upload resolves
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue([]),
        })
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveLateUpload = resolve;
          })
        )
    );
    const vOk = render(<ListaAlunosPage />);
    const inputOk = await screen.findByLabelText(
      "Selecionar arquivo CSV de alunos"
    );
    fireEvent.change(inputOk, { target: { files: [validCsv] } });
    vOk.unmount();
    resolveLateUpload({
      ok: true,
      status: 202,
      json: vi.fn().mockResolvedValue({ message: "late" }),
    });
    await Promise.resolve();

    // 3) Unmount while upload rejects
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: vi.fn().mockResolvedValue([]),
        })
        .mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            rejectLateUpload = reject;
          })
        )
    );
    const vErr = render(<ListaAlunosPage />);
    const inputErr = await screen.findByLabelText(
      "Selecionar arquivo CSV de alunos"
    );
    fireEvent.change(inputErr, { target: { files: [validCsv] } });
    vErr.unmount();
    rejectLateUpload(new Error("late upload error"));
    await Promise.resolve();
  });

  it("loads student data, handles field edits, PATCH error variants, notifications and redirect timer", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    localStorage.setItem("token", "edit-jwt");
    vi.stubEnv("NEXT_PUBLIC_API_URL", "");

    let resolvePendingPatch!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          id: 1,
          matricula: "20241EWBJ0099",
          nome: "Maria Clara",
          cpf: "12345678901",
          tipo_vinculo: "ALUNO",
          curso: "ADS",
          email: "maria@discente.ifpe.edu.br",
          status: true,
          qr_code_hash: "hash",
          created_at: "2026-01-01",
          movimentacoes: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: vi.fn().mockResolvedValue({
          detail: [{ msg: "Value error, CPF inválido." }, {}],
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: vi.fn().mockResolvedValue({ detail: "E-mail já cadastrado." }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: vi.fn().mockRejectedValue(new Error("bad json")),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: vi.fn().mockResolvedValue({ detail: { nested: true } }),
      })
      .mockRejectedValueOnce("raw-network-error")
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePendingPatch = resolve;
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<EditStudentPage />);
    const nomeInput = await screen.findByDisplayValue("Maria Clara");

    // Edit form fields (handleChange)
    await user.clear(nomeInput);
    await user.type(nomeInput, "Maria Atualizada");
    expect(nomeInput).toHaveValue("Maria Atualizada");

    // Back arrow & Cancel buttons navigate to /admin/alunos
    const cancelBtn = screen.getByRole("button", { name: "Cancelar" });
    await user.click(cancelBtn);
    expect(pushMock).toHaveBeenCalledWith("/admin/alunos");

    const allButtons = screen.getAllByRole("button");
    await user.click(allButtons[0]); // Back arrow button
    expect(pushMock).toHaveBeenCalledTimes(2);

    const saveBtn = screen.getByRole("button", { name: /salvar alterações/i });

    // 1) Array detail error + close notification button
    await user.click(saveBtn);
    expect(
      await screen.findByText("CPF inválido. Valor inválido.")
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Fechar notificação" })
    );
    expect(
      screen.queryByText("CPF inválido. Valor inválido.")
    ).not.toBeInTheDocument();

    // 2) String detail error
    await user.click(saveBtn);
    expect(
      await screen.findByText("E-mail já cadastrado.")
    ).toBeInTheDocument();

    // 3) Unparseable error JSON -> fallback "Erro inesperado (500)."
    await user.click(saveBtn);
    expect(
      await screen.findByText("Erro inesperado (500).")
    ).toBeInTheDocument();

    // 4) Non-string / non-array detail -> default fallback
    await user.click(saveBtn);
    expect(
      await screen.findByText("Não foi possível salvar as alterações.")
    ).toBeInTheDocument();

    // 5) Non-Error rejection -> fallback
    await user.click(saveBtn);
    expect(
      await screen.findByText(
        "Ocorreu um erro inesperado ao comunicar com o servidor."
      )
    ).toBeInTheDocument();

    // 6) Loading state + success + 1200ms auto redirect
    localStorage.clear();
    vi.useFakeTimers();
    fireEvent.click(saveBtn);
    expect(screen.getByText("Salvando...")).toBeInTheDocument();

    await act(async () => {
      resolvePendingPatch({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({}),
      });
      await Promise.resolve();
    });

    expect(screen.getByText("Cadastro atualizado")).toBeInTheDocument();
    expect(screen.getByText("Salvo!")).toBeInTheDocument();

    const patchBody = JSON.parse(
      fetchMock.mock.calls[fetchMock.mock.calls.length - 1][1].body as string
    );
    expect(patchBody).not.toHaveProperty("id");
    expect(patchBody).not.toHaveProperty("matricula");
    expect(patchBody).not.toHaveProperty("qr_code_hash");
    expect(patchBody).not.toHaveProperty("created_at");
    expect(patchBody).not.toHaveProperty("movimentacoes");

    pushMock.mockReset();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });
    expect(pushMock).toHaveBeenCalledWith("/admin/alunos");
    consoleSpy.mockRestore();
  });

  it("handles missing params, load errors, empty field fallbacks and unmount in EditStudentPage", async () => {
    const user = userEvent.setup();

    // Missing matricula param
    mockParams = {};
    const unusedFetch = vi.fn();
    vi.stubGlobal("fetch", unusedFetch);
    const vNoParam = render(<EditStudentPage />);
    expect(
      screen.getByText("Carregando informações do aluno...")
    ).toBeInTheDocument();
    expect(unusedFetch).not.toHaveBeenCalled();
    vNoParam.unmount();

    mockParams = { id: "20241EWBJ0099" };

    // GET !res.ok -> error screen & "Voltar para a Lista"
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404 })
    );
    const v404 = render(<EditStudentPage />);
    expect(
      await screen.findByText("Aluno não encontrado ou erro no servidor.")
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Voltar para a Lista" })
    );
    expect(pushMock).toHaveBeenCalledWith("/admin/alunos");
    v404.unmount();

    // GET non-Error rejection
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue("boom"));
    const vRaw = render(<EditStudentPage />);
    expect(await screen.findAllByText("Erro ao carregar")).toHaveLength(2);
    vRaw.unmount();

    // GET empty object -> input value fallbacks
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({}),
      })
    );
    const vEmpty = render(<EditStudentPage />);
    expect(
      await screen.findByText("Modificar Informações do Aluno")
    ).toBeInTheDocument();
    vEmpty.unmount();

    // Unmount during pending GET (resolve & reject)
    let resolveLate!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveLate = resolve;
        })
      )
    );
    const vOk = render(<EditStudentPage />);
    vOk.unmount();
    resolveLate({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ nome: "Late" }),
    });

    let rejectLate!: (reason?: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((_resolve, reject) => {
          rejectLate = reject;
        })
      )
    );
    const vErr = render(<EditStudentPage />);
    vErr.unmount();
    rejectLate(new Error("late"));
    await Promise.resolve();
  });
});
