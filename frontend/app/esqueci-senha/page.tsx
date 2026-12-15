"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { AppVersionBar } from "@/components/layout/AppVersionBar";
import { requestForgotPassword } from "@/services/password";

export default function EsqueciSenhaPage() {
  const [identifier, setIdentifier] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage("");
    setStatusMessage("");

    const normalized = identifier.trim();
    if (!normalized) {
      setErrorMessage("Informe sua matrícula, e-mail ou login.");
      return;
    }

    setSubmitting(true);
    try {
      const message = await requestForgotPassword(normalized);
      setStatusMessage(message);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Erro inesperado ao solicitar recuperação de senha."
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
              Esqueci minha senha
            </h1>
          </div>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
          Informe sua matrícula, login ou e-mail cadastrado. Se a conta existir
          e estiver ativa, enviaremos um link de uso único (válido por 30
          minutos) para redefinir sua senha.
        </p>

        {statusMessage && (
          <div
            role="status"
            className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs sm:text-sm flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{statusMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs sm:text-sm flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="identifier"
              className="block text-xs sm:text-sm font-semibold text-slate-700 mb-1"
            >
              Matrícula, E-mail ou Login
            </label>
            <input
              id="identifier"
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Ex: 20241EWBJ0001 ou usuario@ifpe.edu.br"
              disabled={submitting}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 transition-colors text-xs sm:text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-primary-600 hover:bg-primary-700 disabled:bg-primary-400 text-white font-semibold py-2.5 px-4 rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 text-xs sm:text-sm cursor-pointer disabled:cursor-not-allowed"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Enviando instruções...
              </>
            ) : (
              <>
                <Mail className="w-4 h-4" />
                Enviar link de recuperação
              </>
            )}
          </button>
        </form>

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
