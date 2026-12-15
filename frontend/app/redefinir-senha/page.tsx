"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  KeyRound,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { AppVersionBar } from "@/components/layout/AppVersionBar";
import {
  PasswordInputField,
  PasswordRequirements,
} from "@/components/ui/PasswordRequirements";
import { ApiError } from "@/services/api";
import { requestResetPassword, validateNewPassword } from "@/services/password";

function RedefinirSenhaContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [showRequestNewLink, setShowRequestNewLink] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage("");
    setShowRequestNewLink(false);

    const passwordError = validateNewPassword(newPassword);
    if (passwordError) {
      setErrorMessage(passwordError);
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage("A confirmação da nova senha não confere.");
      return;
    }

    setSubmitting(true);
    try {
      await requestResetPassword({ token, new_password: newPassword });
      router.push("/?notice=password-reset");
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setShowRequestNewLink(true);
      }
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Erro inesperado ao redefinir a senha."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-slate-50 flex flex-col items-center justify-between px-4 py-6 sm:px-6">
      <div className="w-full max-w-md my-auto bg-white rounded-2xl shadow-xl shadow-slate-200/50 border border-slate-100 px-6 py-7 space-y-5">
        <div className="flex items-center gap-3">
          <div className="bg-primary-900 p-2.5 rounded-xl text-white shadow-sm shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-primary-700 uppercase tracking-wider">
              IFPE Campus Belo Jardim
            </p>
            <h1 className="text-xl font-bold text-slate-900 leading-tight">
              Redefinir senha
            </h1>
          </div>
        </div>

        {!token ? (
          <div className="space-y-4">
            <div
              role="alert"
              className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs sm:text-sm flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                Link de redefinição ausente ou inválido. Solicite um novo link
                para continuar.
              </span>
            </div>

            <Link
              href="/esqueci-senha"
              className="w-full bg-primary-600 hover:bg-primary-700 text-white font-semibold py-2.5 px-4 rounded-xl transition-colors shadow-sm flex items-center justify-center gap-2 text-xs sm:text-sm"
            >
              Solicitar novo link
            </Link>
          </div>
        ) : (
          <>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Escolha uma nova senha segura para acessar sua conta. O link de
              recuperação possui validade de 30 minutos e uso único.
            </p>

            {errorMessage && (
              <div
                role="alert"
                className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs sm:text-sm space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
                {showRequestNewLink && (
                  <Link
                    href="/esqueci-senha"
                    className="inline-flex items-center justify-center w-full py-2 px-3 bg-white border border-rose-300 hover:bg-rose-100 text-rose-800 font-semibold rounded-lg text-xs transition-colors"
                  >
                    Voltar para Esqueci minha senha
                  </Link>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
              <PasswordInputField
                id="reset-new-password"
                label="Nova senha"
                value={newPassword}
                onChange={setNewPassword}
                disabled={submitting}
              />

              <PasswordRequirements password={newPassword} />

              <PasswordInputField
                id="reset-confirm-password"
                label="Confirmar nova senha"
                value={confirmPassword}
                onChange={setConfirmPassword}
                disabled={submitting}
              />

              <button
                type="submit"
                disabled={submitting}
                className="w-full bg-primary-600 hover:bg-primary-700 disabled:bg-primary-400 text-white font-semibold py-2.5 px-4 rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 text-xs sm:text-sm cursor-pointer disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Redefinindo...
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    Redefinir senha
                  </>
                )}
              </button>
            </form>
          </>
        )}

        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 font-semibold text-primary-700 hover:text-primary-800"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Voltar ao login
          </Link>
        </div>

        <AppVersionBar />
      </div>
    </div>
  );
}

export default function RedefinirSenhaPage() {
  return (
    <Suspense fallback={null}>
      <RedefinirSenhaContent />
    </Suspense>
  );
}
