"use client";

import React from "react";
import { LogOut } from "lucide-react";
import { getApiBaseUrl } from "@/services/auth";

export default function MobileLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-dvh w-full bg-slate-100 flex flex-col items-center justify-center md:p-4 lg:p-6 print:min-h-0 print:bg-white print:p-0">
      {/* Container responsivo: tela cheia no celular e painel adaptável em tablets/monitores */}
      <div className="w-full md:max-w-4xl lg:max-w-5xl min-h-dvh md:min-h-0 md:h-[calc(100dvh-2rem)] lg:h-[calc(100dvh-3rem)] bg-slate-50 flex flex-col shadow-2xl md:rounded-2xl md:border md:border-slate-200 relative overflow-hidden print:min-h-0 print:h-auto print:max-w-none print:bg-white print:shadow-none print:border-0 print:rounded-none print:overflow-visible">
        {/* Top Bar Mobile Global */}
        <header className="bg-white px-4 sm:px-6 py-2.5 sm:py-3 border-b border-slate-200 flex items-center justify-between shrink-0 z-30 print:hidden">
          <div className="flex items-center gap-3">
            <div className="bg-primary-900 text-white p-1.5 rounded-lg font-bold text-xs">
              IF
            </div>
            <span className="font-bold text-slate-800 text-sm">
              Carteira Estudantil
            </span>
          </div>

          {/* Botão de Logout Direto (Sem dropdown) */}
          <a
            href={`${getApiBaseUrl()}/api/v1/auth/logout`}
            className="p-2 text-rose-600 hover:bg-rose-100 hover:text-rose-700 rounded-lg transition-colors flex items-center gap-2 cursor-pointer"
            aria-label="Sair da conta"
            title="Sair da conta"
          >
            <LogOut className="w-5 h-5" />
          </a>
        </header>

        {/* O conteúdo específico da Carteira ou do Leitor entra aqui! */}
        <div className="flex-1 min-h-0 flex flex-col relative overflow-y-auto print:overflow-visible">
          {children}
        </div>
      </div>
    </div>
  );
}
