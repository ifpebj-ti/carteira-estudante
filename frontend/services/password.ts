import { ApiError } from "@/services/api";
import { getApiBaseUrl, performLogout } from "@/services/auth";
import { extractApiErrorMessage } from "@/services/printedQr";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_BCRYPT_PASSWORD_BYTES = 72;

export interface PasswordRuleCheck {
  id: string;
  label: string;
  met: boolean;
}

const LOGIN_NOTICE_MESSAGES: Record<string, string> = {
  "password-changed":
    "Senha alterada com sucesso. Faça login novamente com a nova senha.",
  "password-reset":
    "Senha redefinida com sucesso. Faça login com a nova senha.",
};

export function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function getPasswordChecks(password: string): PasswordRuleCheck[] {
  return [
    {
      id: "min-length",
      label: "Mínimo de 8 caracteres",
      met: password.length >= MIN_PASSWORD_LENGTH,
    },
    {
      id: "uppercase",
      label: "Pelo menos 1 letra maiúscula",
      met: /[A-Z]/.test(password),
    },
    {
      id: "lowercase",
      label: "Pelo menos 1 letra minúscula",
      met: /[a-z]/.test(password),
    },
    {
      id: "digit",
      label: "Pelo menos 1 número",
      met: /\d/.test(password),
    },
    {
      id: "special",
      label: "Pelo menos 1 caractere especial",
      met: /[^A-Za-z0-9]/.test(password),
    },
  ];
}

export function validateNewPassword(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return "A senha deve conter pelo menos 8 caracteres.";
  }
  if (getUtf8ByteLength(password) > MAX_BCRYPT_PASSWORD_BYTES) {
    return "A senha é muito longa. Utilize uma senha mais curta.";
  }
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/\d/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    return "A senha deve incluir letra maiúscula, minúscula, número e caractere especial.";
  }
  return null;
}

export function resolveLoginNoticeMessage(
  noticeCode?: string | null
): string | null {
  const normalized = noticeCode?.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  return LOGIN_NOTICE_MESSAGES[normalized] ?? null;
}

export function redirectToLoginWithNotice(
  notice: "password-changed" | "password-reset"
): void {
  if (typeof window === "undefined") {
    return;
  }
  // Navegação completa garante limpeza integral de estados locais após troca/redefinição.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/?notice=${notice}`);
}

async function parseJsonMessage(
  res: Response,
  fallbackMessage: string
): Promise<string> {
  const data = (await res.json().catch(() => null)) as {
    message?: string;
  } | null;
  return data?.message || fallbackMessage;
}

export async function requestChangePassword(payload: {
  current_password: string;
  new_password: string;
}): Promise<{ message: string; unauthorized?: boolean }> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/auth/change-password`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    performLogout();
    return { message: "", unauthorized: true };
  }

  if (!res.ok) {
    const message = await extractApiErrorMessage(
      res,
      "Não foi possível alterar a senha.",
      {
        400: "Senha atual incorreta.",
        422: "A nova senha não atende à política de segurança ou é igual à atual.",
        429: "Muitas tentativas. Aguarde 1 minuto antes de tentar novamente.",
      }
    );
    throw new ApiError(res.status, message);
  }

  return {
    message: await parseJsonMessage(
      res,
      "Senha alterada com sucesso. Faça login novamente."
    ),
  };
}

export async function requestForgotPassword(
  identifier: string
): Promise<string> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/auth/forgot-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ identifier: identifier.trim() }),
  });

  if (!res.ok) {
    const message = await extractApiErrorMessage(
      res,
      "Não foi possível enviar a solicitação de recuperação.",
      {
        422: "Informe uma matrícula, e-mail ou login válido.",
        429: "Muitas solicitações. Aguarde 1 minuto antes de tentar novamente.",
      }
    );
    throw new ApiError(res.status, message);
  }

  return parseJsonMessage(
    res,
    "Se a conta existir e estiver ativa, enviaremos as instruções para redefinição de senha."
  );
}

export async function requestResetPassword(payload: {
  token: string;
  new_password: string;
}): Promise<string> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/auth/reset-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const message = await extractApiErrorMessage(
      res,
      "Não foi possível redefinir a senha.",
      {
        400: "Link inválido, expirado (30 minutos) ou já utilizado.",
        422: "A senha informada não atende às regras de segurança.",
        429: "Muitas tentativas. Aguarde 1 minuto antes de tentar novamente.",
      }
    );
    throw new ApiError(res.status, message);
  }

  return parseJsonMessage(
    res,
    "Senha redefinida com sucesso. Faça login com a nova senha."
  );
}
