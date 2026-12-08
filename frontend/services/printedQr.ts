import { performLogout } from "@/services/auth";

export interface PrintedQrCard {
  matricula: string;
  card_version: number;
  qr_token: string;
  qr_type: string;
}

/**
 * Extrai a mensagem de erro retornada pela API (string ou lista de validação FastAPI)
 * com fallback por status HTTP e mensagem padrão.
 */
export async function extractApiErrorMessage(
  res: Response,
  defaultMessage: string,
  statusMessages: Partial<Record<number, string>> = {}
): Promise<string> {
  const errorJson = await res.json().catch(() => null);
  if (errorJson && typeof errorJson.detail === "string") {
    return errorJson.detail;
  }
  if (errorJson && Array.isArray(errorJson.detail)) {
    return errorJson.detail
      .map((item: { msg?: string }) => item.msg || "Dados inválidos.")
      .join(", ");
  }
  return statusMessages[res.status] ?? defaultMessage;
}

export interface RequestPrintedQrOptions {
  method?: "GET" | "POST";
  defaultError: string;
  statusMessages?: Partial<Record<number, string>>;
}

/**
 * Executa chamada autenticada por cookie HttpOnly para obter ou reemitir
 * o QR Code impresso (`printed`) de uma carteira estudantil.
 */
export async function requestPrintedQrCard(
  url: string,
  { method = "GET", defaultError, statusMessages = {} }: RequestPrintedQrOptions
): Promise<PrintedQrCard | null> {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: {
      Accept: "application/json",
    },
  });

  if (res.status === 401) {
    performLogout();
    return null;
  }

  if (!res.ok) {
    const mensagem = await extractApiErrorMessage(
      res,
      defaultError,
      statusMessages
    );
    throw new Error(mensagem);
  }

  const data = (await res.json().catch(() => null)) as PrintedQrCard | null;
  if (!data?.qr_token) {
    throw new Error("QR Code impresso não retornado pelo servidor.");
  }

  return data;
}
