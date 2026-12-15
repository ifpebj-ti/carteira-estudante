"use client";

import { useEffect, useState } from "react";
import { AlertCircle, KeyRound, Loader2, X } from "lucide-react";
import {
  PasswordInputField,
  PasswordRequirements,
} from "@/components/ui/PasswordRequirements";
import {
  redirectToLoginWithNotice,
  requestChangePassword,
  validateNewPassword,
} from "@/services/password";

interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPasswordChanged?: () => void;
}

export function ChangePasswordModal({
  isOpen,
  onClose,
  onPasswordChanged,
}: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, submitting, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleClose = () => {
    if (submitting) return;
    setErrorMessage("");
    onClose();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage("");

    if (!currentPassword) {
      setErrorMessage("Informe sua senha atual.");
      return;
    }

    const passwordError = validateNewPassword(newPassword);
    if (passwordError) {
      setErrorMessage(passwordError);
      return;
    }

    if (newPassword === currentPassword) {
      setErrorMessage("A nova senha deve ser diferente da senha atual.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage("A confirmação da nova senha não confere.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await requestChangePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });

      if (!result.unauthorized) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
        onPasswordChanged?.();
        redirectToLoginWithNotice("password-changed");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Erro inesperado ao alterar a senha."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Alterar Senha"
      onClick={handleClose}
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl p-6 max-w-md w-full max-h-[90dvh] overflow-y-auto shadow-2xl border border-slate-200 relative"
      >
        <button
          type="button"
          onClick={handleClose}
          disabled={submitting}
          aria-label="Fechar janela de alteração de senha"
          className="absolute top-4 right-4 p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-2xl bg-primary-100 text-primary-700 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Alterar Senha
            </h2>
            <p className="text-xs text-slate-500">
              Por segurança, sua sessão atual será encerrada após a troca.
            </p>
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mb-4 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-3">
          <PasswordInputField
            id="current-password"
            label="Senha atual"
            value={currentPassword}
            onChange={setCurrentPassword}
            disabled={submitting}
            autoComplete="current-password"
          />

          <PasswordInputField
            id="new-password"
            label="Nova senha"
            value={newPassword}
            onChange={setNewPassword}
            disabled={submitting}
          />

          <PasswordRequirements password={newPassword} />

          <PasswordInputField
            id="confirm-new-password"
            label="Confirmar nova senha"
            value={confirmPassword}
            onChange={setConfirmPassword}
            disabled={submitting}
          />

          <div className="flex gap-2 pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 px-4 bg-primary-600 hover:bg-primary-700 disabled:bg-primary-400 text-white font-semibold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Salvando...
                </>
              ) : (
                "Salvar nova senha"
              )}
            </button>
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="py-2.5 px-4 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-medium rounded-xl text-xs sm:text-sm transition-colors cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
