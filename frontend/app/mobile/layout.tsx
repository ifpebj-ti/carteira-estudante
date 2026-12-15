"use client";

import React, { useState } from "react";
import { KeyRound, LogOut } from "lucide-react";
import { getApiBaseUrl } from "@/services/auth";
import { ChangePasswordModal } from "@/components/ui/ChangePasswordModal";

export default function MobileLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  return (
    <div className="min-h-dvh md:h-dvh w-full bg-slate-50 flex flex-col relative overflow-hidden print:min-h-0 print:h-auto print:bg-white print:overflow-visible">
      {/* Top Bar Global */}
      <header className="bg-white px-4 sm:px-6 lg:px-8 h-14 md:h-16 border-b border-slate-200 flex items-center justify-between shrink-0 z-30 print:hidden">
        <div className="flex items-center gap-3">
          <div className="bg-primary-900 text-white p-1.5 sm:p-2 rounded-lg font-bold text-xs sm:text-sm">
            IF
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-slate-800 text-sm sm:text-base leading-tight">
              Carteira Estudantil
            </span>
            <span className="hidden sm:inline text-[11px] text-slate-500 leading-tight">
              IFPE Campus Belo Jardim
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setIsChangePasswordOpen(true)}
            aria-label="Alterar senha"
            title="Alterar senha"
            className="px-2.5 py-2 sm:px-3 text-slate-600 hover:bg-slate-100 hover:text-slate-900 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer text-sm font-semibold"
          >
            <KeyRound className="w-4 h-4" />
            <span className="hidden sm:inline">Alterar senha</span>
          </button>

          {/* Botão de Logout Direto (Sem dropdown) */}
          <a
            href={`${getApiBaseUrl()}/api/v1/auth/logout`}
            className="px-2.5 py-2 sm:px-3 text-rose-600 hover:bg-rose-50 hover:text-rose-700 rounded-lg transition-colors flex items-center gap-2 cursor-pointer text-sm font-semibold"
            aria-label="Sair da conta"
            title="Sair da conta"
          >
            <span className="hidden sm:inline">Sair da conta</span>
            <LogOut className="w-5 h-5" />
          </a>
        </div>
      </header>

      {/* O conteúdo específico da Carteira ou do Leitor entra aqui! */}
      <div className="flex-1 min-h-0 flex flex-col relative overflow-y-auto print:overflow-visible">
        {children}
      </div>

      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        onPasswordChanged={() => setIsChangePasswordOpen(false)}
      />
    </div>
  );
}
