"use client";

import { ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { PessoaPhoto } from "@/components/ui/PessoaPhoto";
import { formatVinculoLabel } from "@/services/labels";
import type { PrintedQrCard } from "@/services/printedQr";

export function formatarCPF(cpf?: string): string {
  if (!cpf) return "--";
  const limpo = cpf.replace(/\D/g, "");
  if (limpo.length !== 11) return cpf;
  return limpo.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
}

export function getCardAffiliationLabels(tipoVinculo?: string, curso?: string) {
  const isEstudante = !tipoVinculo || tipoVinculo === "ALUNO";
  return {
    vinculoLabel: formatVinculoLabel(tipoVinculo || "ALUNO"),
    sublabelTitulo: isEstudante ? "Curso" : "Vínculo",
    sublabelValor:
      curso || (isEstudante ? "Não informado" : "IFPE Belo Jardim"),
    identificacaoTitulo: isEstudante ? "Matrícula" : "Identificação",
  };
}

export function CarteiraFoto({
  fotoLocalUrl,
  fotoUrl,
  nome,
  sizes,
  iconClassName,
}: {
  fotoLocalUrl?: string | null;
  fotoUrl?: string;
  nome: string;
  sizes: string;
  iconClassName: string;
}) {
  if (fotoLocalUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={fotoLocalUrl}
        alt={nome}
        className="w-full h-full object-cover"
      />
    );
  }

  return (
    <PessoaPhoto
      src={fotoUrl}
      alt={nome}
      sizes={sizes}
      iconClassName={iconClassName}
    />
  );
}

interface PrintedCardPdfSheetProps {
  printedQr: PrintedQrCard;
  nome: string;
  cpf?: string;
  tipoVinculo?: string;
  curso?: string;
  fotoUrl?: string;
  fotoLocalUrl?: string | null;
  testId?: string;
}

/**
 * Folha exclusiva para impressão/PDF exibida apenas em `@media print`.
 * Utiliza exclusivamente o token `printed` retornado pelo backend.
 */
export function PrintedCardPdfSheet({
  printedQr,
  nome,
  cpf,
  tipoVinculo,
  curso,
  fotoUrl,
  fotoLocalUrl = null,
  testId = "printed-card-pdf",
}: PrintedCardPdfSheetProps) {
  const { vinculoLabel, sublabelTitulo, sublabelValor, identificacaoTitulo } =
    getCardAffiliationLabels(tipoVinculo, curso);

  return (
    <section
      aria-label="Carteira Estudantil para Impressão em PDF"
      data-testid={testId}
      className="hidden print:flex flex-col items-center justify-center w-full py-6"
    >
      <div className="w-[360px] rounded-2xl border border-slate-300 bg-white overflow-hidden">
        <div className="bg-primary-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-primary-200" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-primary-100">
                Instituto Federal
              </p>
              <p className="text-[11px] text-white/80 uppercase">
                Campus Belo Jardim
              </p>
            </div>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border border-white/30 bg-white/10">
            Via {printedQr.card_version}
          </span>
        </div>

        <div className="p-5 flex gap-4 items-center border-b border-slate-200">
          <div className="relative w-20 h-24 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0 flex items-center justify-center">
            <CarteiraFoto
              fotoLocalUrl={fotoLocalUrl}
              fotoUrl={fotoUrl}
              nome={nome}
              sizes="80px"
              iconClassName="w-8 h-8 text-slate-400"
            />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-primary-700">
              {vinculoLabel}
            </p>
            <p className="text-sm font-bold text-slate-900 leading-snug">
              {nome.toUpperCase()}
            </p>
            <p className="text-xs text-slate-600">
              <span className="font-semibold">{identificacaoTitulo}:</span>{" "}
              <span className="font-mono font-bold text-slate-900">
                {printedQr.matricula}
              </span>
            </p>
            <p className="text-xs text-slate-600">
              <span className="font-semibold">CPF:</span>{" "}
              <span className="font-mono">{formatarCPF(cpf)}</span>
            </p>
            <p className="text-xs text-slate-600 truncate">
              <span className="font-semibold">{sublabelTitulo}:</span>{" "}
              {sublabelValor}
            </p>
          </div>
        </div>

        <div className="p-5 flex flex-col items-center text-center bg-slate-50">
          <div className="bg-white p-3 rounded-2xl border border-slate-200">
            <QRCodeSVG
              value={printedQr.qr_token}
              size={180}
              level="M"
              marginSize={2}
            />
          </div>
          <p className="text-[11px] font-semibold text-slate-700 mt-3">
            QR Code para uso offline / impressão
          </p>
          <p className="text-[10px] text-slate-500 mt-0.5">
            Válido enquanto o vínculo estiver ativo e não houver reemissão da
            via.
          </p>
        </div>
      </div>
    </section>
  );
}
