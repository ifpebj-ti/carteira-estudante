import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authService from "@/services/auth";

const scannerState = vi.hoisted(() => ({
  capturedOnScan: null as ((codes: Array<{ rawValue: string }>) => void) | null,
  capturedOnError: null as ((err: unknown) => void) | null,
  capturedConstraints: undefined as MediaTrackConstraints | undefined,
  mockDevices: [{ deviceId: "cam-1", label: "Câmera Principal" }] as Array<{
    deviceId: string;
    label: string;
  }>,
  mockVideoEl: null as HTMLVideoElement | null,
  capturedZxingConfig: null as {
    overrides: { locateFile: (path: string, prefix: string) => string };
  } | null,
}));

vi.mock("@yudiel/react-qr-scanner", async () => {
  const React = await import("react");
  const MockScanner = React.forwardRef(
    (
      {
        onScan,
        onError,
        constraints,
      }: {
        onScan: (codes: Array<{ rawValue: string }>) => void;
        onError: (err: unknown) => void;
        constraints?: MediaTrackConstraints;
      },
      ref: React.ForwardedRef<{
        getVideoElement: () => HTMLVideoElement | null;
      }>
    ) => {
      scannerState.capturedOnScan = onScan;
      scannerState.capturedOnError = onError;
      scannerState.capturedConstraints = constraints;
      React.useImperativeHandle(ref, () => ({
        getVideoElement: () => scannerState.mockVideoEl,
      }));
      return React.createElement("div", { "data-testid": "qr-scanner" });
    }
  );
  MockScanner.displayName = "MockScanner";

  return {
    Scanner: MockScanner,
    outline: vi.fn(),
    prepareZXingModule: (config: {
      overrides: { locateFile: (path: string, prefix: string) => string };
    }) => {
      scannerState.capturedZxingConfig = config;
    },
    useDevices: () => scannerState.mockDevices,
  };
});

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} />
  ),
}));

import QrScannerPage from "@/app/mobile/leitor/page";

describe("app/mobile/leitor/page (Sessão de Portaria, Scan e Erros)", () => {
  let performLogoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    scannerState.capturedOnScan = null;
    scannerState.capturedOnError = null;
    scannerState.capturedConstraints = undefined;
    scannerState.mockDevices = [
      { deviceId: "cam-1", label: "Câmera Principal" },
    ];
    scannerState.mockVideoEl = null;
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.ifpe.edu.br");
    performLogoutSpy = vi
      .spyOn(authService, "performLogout")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("configures local ZXing wasm path override on module load", () => {
    expect(scannerState.capturedZxingConfig).not.toBeNull();
    const { locateFile } = scannerState.capturedZxingConfig!.overrides;
    expect(locateFile("zxing_reader.wasm", "/cdn/")).toBe(
      "/wasm/zxing_reader.wasm"
    );
    expect(locateFile("other.js", "/cdn/")).toBe("/cdn/other.js");
  });

  it("triggers logout on 401, displays session mismatch overlay on 403 and ignores 500 on session check", async () => {
    const fetch401 = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: vi.fn().mockResolvedValue({ detail: "Não autenticado" }),
    });
    vi.stubGlobal("fetch", fetch401);

    const view401 = render(<QrScannerPage />);
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });
    view401.unmount();

    const fetch403 = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: vi.fn().mockResolvedValue({
        detail: "Acesso negado: privilégios insuficientes",
      }),
    });
    vi.stubGlobal("fetch", fetch403);

    const view403 = render(<QrScannerPage />);
    expect(
      await screen.findByText("Sessão de portaria inativa")
    ).toBeInTheDocument();
    expect(screen.getByText("SESSÃO INATIVA")).toBeInTheDocument();
    const loginPorteiroBtn = screen.getByRole("button", {
      name: "Entrar como Porteiro",
    });
    expect(loginPorteiroBtn).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(loginPorteiroBtn);
    expect(performLogoutSpy).toHaveBeenCalledTimes(2);
    view403.unmount();

    // 500 on /auth/me -> does not logout or set session error
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: vi.fn().mockResolvedValue({ detail: "Erro interno" }),
      })
    );
    const view500 = render(<QrScannerPage />);
    await waitFor(() => {
      expect(
        screen.queryByText("Sessão de portaria inativa")
      ).not.toBeInTheDocument();
    });
    view500.unmount();

    // Unmount before /auth/me settles (both resolve and reject)
    let resolveLate!: (value: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveLate = resolve;
        })
      )
    );
    const vPendingOk = render(<QrScannerPage />);
    vPendingOk.unmount();
    resolveLate({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ id: 1 }),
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
    const vPendingErr = render(<QrScannerPage />);
    vPendingErr.unmount();
    rejectLate(new Error("late"));
    await Promise.resolve();
  });

  it("validates scanned QR codes, handles debounce/reset/SAIDA/loading and navigates tabs", async () => {
    const user = userEvent.setup();
    let resolveScan!: (value: unknown) => void;
    let resolveHistory!: (value: unknown) => void;

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ id: 1, perfil: "PORTEIRO" }),
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveScan = resolve;
        })
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveHistory = resolve;
        })
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue([]),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerPage />);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.ifpe.edu.br/api/v1/auth/me",
        expect.objectContaining({ credentials: "include" })
      );
    });

    // Clicking Leitor when already on Leitor is a no-op
    await user.click(screen.getByRole("button", { name: /^leitor$/i }));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Empty codes and whitespace token are ignored
    await act(async () => {
      scannerState.capturedOnScan?.([]);
      scannerState.capturedOnScan?.([{ rawValue: "   " }]);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Valid scan shows loading overlay
    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "signed-qr-token" }]);
    });
    expect(screen.getByText("Validando...")).toBeInTheDocument();

    // Debounce / processing guard ignores rapid re-scan
    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "second-token" }]);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.useFakeTimers();
    await act(async () => {
      resolveScan({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          status: true,
          student_name: "João Silva",
          student_photo_url: "/static/photos/joao.jpg",
          student_tipo_vinculo: "ALUNO",
          movement_type: "ENTRADA",
          local_acesso: "PORTARIA",
        }),
      });
      await Promise.resolve();
    });

    expect(screen.getByText("Acesso Permitido!")).toBeInTheDocument();
    expect(
      screen.getByText("João Silva - Entrada • Portaria")
    ).toBeInTheDocument();

    // After 3s reset timeout clears feedback
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.queryByText("Acesso Permitido!")).not.toBeInTheDocument();
    vi.useRealTimers();

    // Switch to Histórico tab (loading state first, then populated list)
    await user.click(screen.getByRole("button", { name: /histórico/i }));
    expect(screen.getByText("Carregando histórico...")).toBeInTheDocument();

    await act(async () => {
      resolveHistory({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue([
          {
            id: 9,
            pessoa_id: 1,
            pessoa_nome: "João Silva",
            pessoa_tipo_vinculo: "ALUNO",
            tipo: "ENTRADA",
            local_acesso: "PORTARIA",
            data_hora: "2026-11-26T08:30:00Z",
          },
          {
            id: 10,
            pessoa_id: 2,
            pessoa_nome: "Maria Souza",
            pessoa_tipo_vinculo: "PROFESSOR",
            tipo: "SAIDA",
            local_acesso: "PORTARIA",
            data_hora: "2026-11-26T12:30:00Z",
          },
        ]),
      });
      await Promise.resolve();
    });
    expect(await screen.findByText("João Silva")).toBeInTheDocument();
    expect(screen.getByText("Maria Souza")).toBeInTheDocument();
    expect(screen.getByText(/Saída • Portaria/i)).toBeInTheDocument();

    // Refresh button -> empty history state
    await user.click(screen.getByRole("button", { name: /atualizar/i }));
    expect(
      await screen.findByText("Nenhuma movimentação registrada ainda.")
    ).toBeInTheDocument();

    // Switch back to Leitor tab
    await user.click(screen.getByRole("button", { name: /^leitor$/i }));
    expect(screen.getByText("Escanear QR")).toBeInTheDocument();
  });

  it("handles denied scan, SAIDA without photo, 401/403/non-Error during scan and history, and focus revalidation", async () => {
    const user = userEvent.setup();
    const nowSpy = vi.spyOn(Date, "now");
    let currentTime = 10_000;
    nowSpy.mockImplementation(() => currentTime);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ id: 1, perfil: "PORTEIRO" }),
      })
      // scan 1: SAIDA success without photo
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          status: true,
          student_name: "Ana Saída",
          movement_type: "SAIDA",
          local_acesso: "PORTARIA",
        }),
      })
      // scan 2: denied without photo
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({
          status: false,
          student_name: "Carlos Bloqueado",
          movement_type: "ENTRADA",
          local_acesso: "PORTARIA",
        }),
      })
      // scan 3: non-Error rejection
      .mockRejectedValueOnce("raw-scan-err")
      // focus revalidation
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ id: 1, perfil: "PORTEIRO" }),
      })
      // history non-Error rejection
      .mockRejectedValueOnce("raw-history-err")
      // history 403 session mismatch
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: vi.fn().mockResolvedValue({ detail: "Sem permissão" }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const view1 = render(<QrScannerPage />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    // Scan 1: SAIDA without photo -> ShieldCheck branch
    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "saida-qr" }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      screen.getByText("Ana Saída - Saída • Portaria")
    ).toBeInTheDocument();

    // Debounce check (< 3000ms after previous scan even if unlocked)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    currentTime += 1000;
    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "too-soon-qr" }]);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Advance clock >= 3000ms for Scan 2: denied
    currentTime += 4000;
    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "blocked-qr" }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      screen.getByText("Carlos Bloqueado - Acesso bloqueado.")
    ).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    // Scan 3: non-Error rejection
    currentTime += 4000;
    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "raw-err-qr" }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("Token inválido ou expirado.")).toBeInTheDocument();

    vi.useRealTimers();

    // Visibility hidden -> ignored, then visible -> revalidates /auth/me
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    fireEvent(document, new Event("visibilitychange"));
    expect(fetchMock).toHaveBeenCalledTimes(4);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

    // History tab: non-Error failure, then 403 session mismatch in history tab
    await user.click(screen.getByRole("button", { name: /histórico/i }));
    expect(
      await screen.findByText("Não foi possível carregar o histórico.")
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /atualizar/i }));
    expect(
      await screen.findAllByText("Sessão de portaria inativa")
    ).toHaveLength(2);
    view1.unmount();

    // 401 during scan -> performLogout and returns to idle
    currentTime += 5000;
    const fetch401Scan = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ id: 1, perfil: "PORTEIRO" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: vi.fn().mockResolvedValue({ detail: "Sessão expirada" }),
      });
    vi.stubGlobal("fetch", fetch401Scan);

    const view2 = render(<QrScannerPage />);
    await waitFor(() => expect(fetch401Scan).toHaveBeenCalledTimes(1));

    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "expired-session-qr" }]);
    });
    await waitFor(() => {
      expect(performLogoutSpy).toHaveBeenCalledTimes(1);
    });
    view2.unmount();

    // Scan Error instance + unmount clears pending timeout
    currentTime += 5000;
    const fetchScanErr = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ id: 1, perfil: "PORTEIRO" }),
      })
      .mockRejectedValueOnce(new Error("Sem conexão com a portaria"));
    vi.stubGlobal("fetch", fetchScanErr);

    const view3 = render(<QrScannerPage />);
    await waitFor(() => expect(fetchScanErr).toHaveBeenCalledTimes(1));

    await act(async () => {
      scannerState.capturedOnScan?.([{ rawValue: "net-err-qr" }]);
    });
    expect(
      await screen.findByText("Sem conexão com a portaria")
    ).toBeInTheDocument();
    view3.unmount();

    nowSpy.mockRestore();
  });

  it("handles camera readiness events, device switching, overconstrained fallback and error variants", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    scannerState.mockDevices = [
      { deviceId: "cam-1", label: "Câmera Traseira" },
      { deviceId: "cam-2", label: "" },
    ];
    scannerState.mockVideoEl = document.createElement("video");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ id: 1, perfil: "PORTEIRO" }),
      })
    );

    render(<QrScannerPage />);
    await waitFor(() => expect(scannerState.capturedOnError).not.toBeNull());

    // Initially "INICIANDO"
    expect(screen.getByText("INICIANDO")).toBeInTheDocument();

    // Playing event without srcObject -> still INICIANDO
    act(() => {
      scannerState.mockVideoEl!.dispatchEvent(new Event("playing"));
    });
    expect(screen.getByText("INICIANDO")).toBeInTheDocument();

    // Playing event with srcObject -> becomes "AO VIVO"
    Object.defineProperty(scannerState.mockVideoEl, "srcObject", {
      configurable: true,
      value: {},
    });
    act(() => {
      scannerState.mockVideoEl!.dispatchEvent(new Event("loadeddata"));
    });
    expect(screen.getByText("AO VIVO")).toBeInTheDocument();

    // Overconstrained error triggers relaxed constraints automatically (no selectedDeviceId)
    await act(async () => {
      scannerState.capturedOnError?.({
        kind: "overconstrained",
        message: "Constraints fail",
      });
    });
    expect(scannerState.capturedConstraints).toEqual({
      facingMode: undefined,
      width: {},
      height: {},
    });

    // Second overconstrained while already relaxed shows camera error
    await act(async () => {
      scannerState.capturedOnError?.({
        kind: "overconstrained",
        message: "Still failing",
      });
    });
    expect(screen.getByText("Configuração incompatível")).toBeInTheDocument();
    expect(screen.getByText("INDISPONÍVEL")).toBeInTheDocument();

    // Switch device via camera selector (device without label uses fallback "Câmera 2")
    const select = screen.getByLabelText("Selecionar câmera");
    expect(
      screen.getByRole("option", { name: "Câmera 2" })
    ).toBeInTheDocument();
    await user.selectOptions(select, "cam-2");
    expect(scannerState.capturedConstraints).toEqual({
      deviceId: { exact: "cam-2" },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    });

    // Overconstrained with selectedDeviceId uses relaxed deviceId constraints
    await act(async () => {
      scannerState.capturedOnError?.({
        kind: "overconstrained",
        message: "Device fail",
      });
    });
    expect(scannerState.capturedConstraints).toEqual({
      deviceId: "cam-2",
      width: {},
      height: {},
    });

    // Unknown error with Error instance
    await act(async () => {
      scannerState.capturedOnError?.(new Error("Erro genérico de vídeo"));
    });
    expect(
      screen.getByText("Não foi possível acessar a câmera")
    ).toBeInTheDocument();
    expect(screen.getByText("Erro genérico de vídeo")).toBeInTheDocument();

    // Unknown error with empty message string -> fallback description
    await act(async () => {
      scannerState.capturedOnError?.("");
    });
    expect(
      screen.getByText(
        "Verifique as permissões do navegador e se há uma câmera conectada."
      )
    ).toBeInTheDocument();

    // Permission denied + retry button
    await act(async () => {
      scannerState.capturedOnError?.({
        kind: "permission-denied",
        message: "Denied",
      });
    });
    expect(
      screen.getByText("Permissão da câmera bloqueada")
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /tentar novamente/i }));
    expect(
      screen.queryByText("Permissão da câmera bloqueada")
    ).not.toBeInTheDocument();

    consoleSpy.mockRestore();
  });
});
