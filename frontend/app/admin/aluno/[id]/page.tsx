"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { PessoaPhoto } from "@/components/ui/PessoaPhoto";
import {
  PrintedCardPdfSheet,
  formatarCPF,
} from "@/components/ui/PrintedCardPdfSheet";
import { getApiBaseUrl, performLogout } from "@/services/auth";
import { requestPrintedQrCard, type PrintedQrCard } from "@/services/printedQr";
import {
  FileText,
  Settings,
  Edit,
  Printer,
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  Users,
  LayoutDashboard,
  ShieldCheck,
  Download,
  Loader2,
  AlertCircle,
  CreditCard,
  ArrowLeft,
  RefreshCw,
  CheckCircle2,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

// --- INTERFACES ALINHADAS COM O BACKEND ---
interface Movimentacao {
  id: number;
  tipo: string;
  data_hora: string;
  operador_nome: string;
}

interface Aluno {
  id: number | string;
  matricula: string;
  nome: string;
  cpf?: string;
  tipo_vinculo?: string;
  curso?: string;
  modalidade?: string;
  status_matricula?: string;
  data_nascimento?: string;
  email?: string;
  foto_url?: string;
  status: boolean; // true para Ativo/Liberado, false para Inativo/Suspenso
  qr_code_hash?: string;
  card_version?: number;
  created_at?: string;
  movimentacoes?: Movimentacao[];
}

export default function AlunoDetailsPage() {
  const params = useParams();
  // O Next.js passa o nome da pasta [id] para os params, mas sabemos que é a matrícula
  const matricula = params?.id as string;

  const [aluno, setAluno] = useState<Aluno | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [printedQr, setPrintedQr] = useState<PrintedQrCard | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [loadingPrint, setLoadingPrint] = useState(false);
  const [reissuing, setReissuing] = useState(false);
  const [confirmingReissue, setConfirmingReissue] = useState(false);
  const [cardActionError, setCardActionError] = useState("");
  const [cardActionSuccess, setCardActionSuccess] = useState("");

  useEffect(() => {
    let isMounted = true;
    if (!matricula) return;

    const fetchAluno = async () => {
      setCarregando(true);
      setErro("");
      setPrintedQr(null);
      setIsPrinting(false);
      setConfirmingReissue(false);
      setCardActionError("");
      setCardActionSuccess("");
      try {
        const apiBaseUrl = getApiBaseUrl();
        const encodedMatricula = encodeURIComponent(matricula);
        const res = await fetch(
          `${apiBaseUrl}/api/v1/pessoas/${encodedMatricula}`,
          {
            credentials: "include",
            headers: {
              Accept: "application/json",
            },
          }
        );

        if (res.status === 401) {
          performLogout();
          return;
        }

        if (!res.ok) {
          throw new Error(
            `Erro na requisição ao backend: status ${res.status}`
          );
        }

        const data = (await res.json()) as Aluno | null;

        if (!isMounted) {
          return;
        }

        setAluno(data);

        if (data) {
          try {
            const qrRes = await fetch(
              `${apiBaseUrl}/api/v1/pessoas/${encodedMatricula}/printed-qr`,
              {
                credentials: "include",
                headers: {
                  Accept: "application/json",
                },
              }
            );
            if (isMounted && qrRes.ok) {
              const qrData = (await qrRes
                .json()
                .catch(() => null)) as PrintedQrCard | null;
              if (isMounted && qrData?.qr_token) {
                setPrintedQr(qrData);
              }
            }
          } catch {
            // Falha transitória no pré-carregamento preserva a visualização dos dados cadastrais
          }
        }
      } catch (err) {
        if (isMounted) {
          const errorObject = err as Error;
          setErro(
            errorObject.message ||
              "Erro ao carregar os dados do aluno no servidor."
          );
        }
      } finally {
        if (isMounted) {
          setCarregando(false);
        }
      }
    };

    fetchAluno();

    return () => {
      isMounted = false;
    };
  }, [matricula]);

  useEffect(() => {
    if (!isPrinting || !printedQr) return;

    const handleAfterPrint = () => {
      setIsPrinting(false);
    };

    window.addEventListener("afterprint", handleAfterPrint);
    let innerFrameId = 0;
    const outerFrameId = window.requestAnimationFrame(() => {
      innerFrameId = window.requestAnimationFrame(() => {
        window.print();
      });
    });

    return () => {
      window.cancelAnimationFrame(outerFrameId);
      window.cancelAnimationFrame(innerFrameId);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
  }, [isPrinting, printedQr]);

  const handlePrintOrDownloadCard = async () => {
    setLoadingPrint(true);
    setCardActionError("");
    setIsPrinting(false);

    try {
      const apiBaseUrl = getApiBaseUrl();
      const encodedMatricula = encodeURIComponent(matricula);
      const data = await requestPrintedQrCard(
        `${apiBaseUrl}/api/v1/pessoas/${encodedMatricula}/printed-qr`,
        {
          defaultError:
            "Não foi possível obter o QR Code impresso da carteira.",
          statusMessages: {
            403: "Sem permissão de administrador para emitir esta carteira.",
            404: "Estudante não encontrado para emissão de QR impresso.",
          },
        }
      );

      if (data) {
        setPrintedQr(data);
        setAluno((prev) =>
          prev ? { ...prev, card_version: data.card_version } : prev
        );
        setIsPrinting(true);
      }
    } catch (err) {
      setCardActionError(
        err instanceof Error
          ? err.message
          : "Erro inesperado ao preparar impressão da carteira."
      );
    } finally {
      setLoadingPrint(false);
    }
  };

  const handleReissueCard = async () => {
    setReissuing(true);
    setCardActionError("");
    setCardActionSuccess("");

    try {
      const apiBaseUrl = getApiBaseUrl();
      const encodedMatricula = encodeURIComponent(matricula);
      const data = await requestPrintedQrCard(
        `${apiBaseUrl}/api/v1/pessoas/${encodedMatricula}/reissue-card`,
        {
          method: "POST",
          defaultError: "Não foi possível reemitir a via da carteira.",
          statusMessages: {
            403: "Sem permissão de administrador para reemitir a carteira.",
            404: "Estudante não encontrado para reemissão de via.",
          },
        }
      );

      if (data) {
        setPrintedQr(data);
        setAluno((prev) =>
          prev ? { ...prev, card_version: data.card_version } : prev
        );
        setConfirmingReissue(false);
        setCardActionSuccess(
          `Nova via emitida com sucesso (Via ${data.card_version}). O QR Code impresso anterior foi invalidado.`
        );
      }
    } catch (err) {
      setCardActionError(
        err instanceof Error
          ? err.message
          : "Erro inesperado ao reemitir a via da carteira."
      );
    } finally {
      setReissuing(false);
    }
  };

  if (carregando) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 text-slate-500">
        <Loader2 className="w-8 h-8 text-primary-600 animate-spin" />
        <p className="font-medium text-sm">Carregando dados do estudante...</p>
      </div>
    );
  }

  if (erro || !aluno) {
    return (
      <div className="p-4 md:p-8 max-w-6xl mx-auto">
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 flex flex-col items-center text-center gap-4">
          <AlertCircle className="w-10 h-10 text-rose-500" />
          <div>
            <h3 className="text-lg font-bold text-slate-900 mb-1">
              Erro ao carregar perfil
            </h3>
            <p className="text-sm text-slate-600 max-w-md mx-auto mb-4">
              {erro ||
                "Não foi possível carregar os dados. Verifique se a API está online ou se a matrícula informada existe."}
            </p>
          </div>
          <div className="flex gap-3">
            <Link
              href="/admin/alunos"
              className="px-5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-sm"
            >
              Voltar à Lista
            </Link>
            <button
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 bg-primary-600 hover:bg-primary-700 text-white rounded-xl text-sm font-semibold transition-colors shadow-sm"
            >
              Tentar Novamente
            </button>
          </div>
        </div>
      </div>
    );
  }

  const cardVersion = printedQr?.card_version ?? aluno.card_version;
  const cardQrValue =
    printedQr?.qr_token || aluno.qr_code_hash || aluno.matricula || "sem-hash";

  return (
    <>
      <div className="flex-1 flex flex-col w-full p-3 sm:p-4 gap-3 sm:gap-4 min-h-0 print:hidden">
        {/* Cabeçalho da Página */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 shrink-0">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <Link
              href="/admin/alunos"
              className="p-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-slate-600 transition-colors hidden sm:block shrink-0"
              title="Voltar para a lista"
            >
              <ArrowLeft className="w-5 h-5" />
            </Link>
            <div className="relative w-12 h-12 md:w-14 md:h-14 bg-slate-100 rounded-full flex items-center justify-center border-2 border-white shadow-sm overflow-hidden shrink-0 z-0">
              <PessoaPhoto
                src={aluno.foto_url}
                alt={aluno.nome}
                sizes="(max-width: 768px) 48px, 56px"
                iconClassName="w-6 h-6 text-slate-400"
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl lg:text-2xl font-bold text-slate-900 truncate">
                  {aluno.nome}
                </h1>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] md:text-xs font-semibold uppercase tracking-wide ${
                    aluno.status
                      ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
                      : "bg-rose-100 text-rose-700 border border-rose-200"
                  }`}
                >
                  {aluno.status ? "Ativo / Liberado" : "Inativo / Suspenso"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs md:text-sm text-slate-500">
                <span className="flex items-center gap-1 font-mono">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />{" "}
                  {aluno.matricula}
                </span>
                <span className="hidden md:inline">•</span>
                <span className="flex items-center gap-1 truncate">
                  <Settings className="w-3.5 h-3.5 text-slate-400" />{" "}
                  {aluno.curso || "Curso não informado"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-row items-center gap-2.5 w-full sm:w-auto shrink-0">
            <Link
              href={`/admin/editar/${aluno.matricula}`}
              className="flex-1 sm:flex-initial inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-sm font-semibold justify-center transition-colors shadow-sm"
            >
              <Edit className="w-4 h-4" /> Editar Perfil
            </Link>
            <button
              type="button"
              onClick={() => void handlePrintOrDownloadCard()}
              disabled={loadingPrint || reissuing}
              className="flex-1 sm:flex-initial inline-flex items-center gap-2 px-4 py-2 bg-primary-600 hover:bg-primary-700 disabled:bg-primary-400 disabled:cursor-not-allowed text-white rounded-xl text-sm font-semibold justify-center transition-colors shadow-sm cursor-pointer"
            >
              {loadingPrint ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Gerando...
                </>
              ) : (
                <>
                  <Printer className="w-4 h-4" /> Imprimir Carteira
                </>
              )}
            </button>
          </div>
        </div>

        {/* Grid Principal */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4 flex-1 min-h-0">
          <div className="lg:col-span-2 flex flex-col gap-3 sm:gap-4 min-h-0">
            {/* Informações Detalhadas */}
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-3.5 sm:p-4 lg:p-5 shrink-0">
              <div className="flex items-center gap-2 mb-3 text-slate-800">
                <FileText className="w-4 h-4 sm:w-5 sm:h-5 text-slate-500" />
                <h2 className="text-base xl:text-lg font-bold">
                  Informações Detalhadas
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-3.5 xl:gap-y-4">
                <div className="border-b border-slate-100 pb-2.5">
                  <p className="text-[11px] xl:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-0.5 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" /> Nome Completo
                  </p>
                  <p className="text-sm xl:text-base font-medium text-slate-900">
                    {aluno.nome}
                  </p>
                </div>

                <div className="border-b border-slate-100 pb-2.5">
                  <p className="text-[11px] xl:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-0.5 flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5" /> CPF
                  </p>
                  <p className="text-sm xl:text-base font-medium text-slate-900 font-mono">
                    {formatarCPF(aluno.cpf)}
                  </p>
                </div>

                <div className="border-b border-slate-100 pb-2.5">
                  <p className="text-[11px] xl:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-0.5 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" /> Nº de Matrícula
                  </p>
                  <p className="text-sm xl:text-base font-medium text-slate-900 font-mono">
                    {aluno.matricula}
                  </p>
                </div>

                <div className="border-b border-slate-100 pb-2.5 xl:border-0 xl:pb-0">
                  <p className="text-[11px] xl:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-0.5 flex items-center gap-1.5">
                    <Settings className="w-3.5 h-3.5" /> Status da Matrícula
                  </p>
                  <p className="text-sm xl:text-base font-medium text-slate-900">
                    {aluno.status_matricula ||
                      (aluno.status ? "Ativo" : "Inativo")}
                  </p>
                </div>

                <div className="border-b border-slate-100 pb-2.5 sm:pb-0 sm:border-0">
                  <p className="text-[11px] xl:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-0.5 flex items-center gap-1.5">
                    <LayoutDashboard className="w-3.5 h-3.5" /> Curso /
                    Modalidade
                  </p>
                  <p className="text-sm xl:text-base font-medium text-slate-900">
                    {aluno.curso || "Não informado"}
                    {aluno.modalidade ? ` (${aluno.modalidade})` : ""}
                  </p>
                </div>

                <div>
                  <p className="text-[11px] xl:text-xs font-semibold text-slate-400 uppercase tracking-wider mb-0.5 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" /> E-mail Institucional
                  </p>
                  <p className="text-sm xl:text-base font-medium text-slate-900 break-all">
                    {aluno.email || "--"}
                  </p>
                </div>
              </div>
            </div>

            {/* Cards de Estatísticas */}
            <div className="grid grid-cols-3 gap-2.5 sm:gap-4 shrink-0">
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-3 sm:p-4 flex flex-col">
                <p className="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5 truncate">
                  Acessos Registrados
                </p>
                <div className="flex items-end justify-between mt-auto gap-1">
                  <span className="text-xl sm:text-2xl lg:text-3xl font-bold text-slate-900">
                    {aluno.movimentacoes?.length || 0}
                  </span>
                  <span className="hidden sm:inline text-xs font-semibold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md">
                    Ativo
                  </span>
                </div>
              </div>

              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-3 sm:p-4 flex flex-col">
                <p className="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5 truncate">
                  Média Permanência
                </p>
                <div className="flex items-end justify-between mt-auto gap-1">
                  <span className="text-xl sm:text-2xl lg:text-3xl font-bold text-slate-900">
                    --
                  </span>
                  <Clock className="w-4 h-4 sm:w-5 sm:h-5 text-slate-400" />
                </div>
              </div>

              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-3 sm:p-4 flex flex-col">
                <p className="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5 truncate">
                  Status no Sistema
                </p>
                <div className="flex items-center gap-1.5 sm:gap-2 mt-auto">
                  <div
                    className={`w-2.5 h-2.5 rounded-full animate-pulse shrink-0 ${
                      aluno.status ? "bg-emerald-500" : "bg-rose-500"
                    }`}
                  ></div>
                  <span className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    {aluno.status ? "Sincronizado" : "Bloqueado"}
                  </span>
                </div>
              </div>
            </div>

            {/* Histórico de Movimentações */}
            <div className="flex-1 min-h-0 bg-white rounded-2xl shadow-sm border border-slate-200 p-4 lg:p-5 flex flex-col">
              <div className="flex items-center justify-between mb-3 shrink-0">
                <h2 className="text-base font-bold text-slate-800">
                  Histórico de Movimentações
                </h2>
                <button className="text-xs md:text-sm font-medium text-primary-600 hover:text-primary-700 transition-colors">
                  Ver Completo &rsaquo;
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-x-auto overflow-y-auto max-h-64 lg:max-h-none">
                <table className="w-full text-sm text-left border-collapse">
                  <thead className="text-[11px] md:text-xs text-slate-500 uppercase bg-slate-50 border-y border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-3 sm:px-4 py-2.5 font-semibold">
                        Movimento
                      </th>
                      <th className="px-3 sm:px-4 py-2.5 font-semibold">
                        Data e Horário
                      </th>
                      <th className="hidden sm:table-cell px-3 sm:px-4 py-2.5 font-semibold">
                        Operador
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!aluno.movimentacoes ||
                    aluno.movimentacoes.length === 0 ? (
                      <tr>
                        <td
                          colSpan={3}
                          className="px-4 py-6 text-center text-slate-500"
                        >
                          Nenhuma movimentação registrada para este aluno.
                        </td>
                      </tr>
                    ) : (
                      aluno.movimentacoes.map((mov) => (
                        <tr
                          key={mov.id}
                          className="hover:bg-slate-50/50 transition-colors"
                        >
                          <td className="px-3 sm:px-4 py-2.5">
                            <span
                              className={`inline-flex items-center gap-1.5 font-medium ${
                                mov.tipo === "ENTRADA"
                                  ? "text-emerald-600"
                                  : "text-rose-500"
                              }`}
                            >
                              {mov.tipo === "ENTRADA" ? (
                                <ArrowUpRight className="w-4 h-4" />
                              ) : (
                                <ArrowDownRight className="w-4 h-4" />
                              )}
                              {mov.tipo === "ENTRADA" ? "Entrada" : "Saída"}
                            </span>
                          </td>
                          <td className="px-3 sm:px-4 py-2.5 text-slate-600 text-xs sm:text-sm font-mono">
                            {new Date(mov.data_hora).toLocaleString("pt-BR")}
                          </td>
                          <td className="hidden sm:table-cell px-3 sm:px-4 py-2.5 text-slate-500 italic text-xs sm:text-sm truncate max-w-[140px]">
                            {mov.operador_nome || "Catraca Automática"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Coluna Lateral: Carteira Digital e Certificação */}
          <div className="flex flex-col gap-3 sm:gap-4 min-h-0">
            {/* Visualização da Carteira Digital */}
            <div className="flex-1 bg-white rounded-2xl shadow-sm border border-slate-200 p-3.5 sm:p-4 lg:p-5 relative overflow-hidden flex flex-col justify-between">
              <div className="flex justify-between items-center mb-3 gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Carteira Digital
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Representação visual da credencial.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {cardVersion !== undefined && (
                    <span
                      data-testid="card-version-badge"
                      className="px-2 py-0.5 text-xs font-bold rounded-full bg-slate-100 text-slate-700"
                    >
                      Via {cardVersion}
                    </span>
                  )}
                  <span
                    className={`w-fit px-2.5 py-0.5 text-xs font-bold rounded-full shrink-0 ${
                      aluno.status
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-rose-100 text-rose-700"
                    }`}
                  >
                    {aluno.status ? "Digital Ativa" : "Inativa"}
                  </span>
                </div>
              </div>

              {/* Cartão de Identificação Visual */}
              <div className="w-full max-w-[400px] mx-auto my-auto bg-gradient-to-br from-primary-800 to-primary-950 rounded-2xl shadow-xl overflow-hidden relative">
                <div className="absolute top-0 right-0 w-36 h-36 bg-white/5 rounded-full blur-2xl -mr-10 -mt-10"></div>

                <div className="p-3.5 sm:p-4 xl:p-5 border-b border-white/10 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 xl:w-6 xl:h-6 text-primary-200" />
                    <div>
                      <p className="text-[10px] sm:text-xs text-primary-200 font-bold leading-tight uppercase tracking-wider">
                        Instituto Federal
                      </p>
                      <p className="text-[9px] sm:text-[10px] text-white/70 leading-tight uppercase">
                        Carteira de Estudante Digital
                      </p>
                    </div>
                  </div>
                  <span className="text-[9px] sm:text-[10px] font-bold text-emerald-400 border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 rounded">
                    VÁLIDA
                  </span>
                </div>

                <div className="p-4 sm:p-5 xl:p-6 flex gap-3.5 sm:gap-4 items-center">
                  <div className="relative w-16 h-20 sm:w-20 sm:h-24 xl:w-24 xl:h-28 bg-white/10 rounded-lg shrink-0 overflow-hidden border-2 border-white/20 z-0 flex items-center justify-center">
                    <PessoaPhoto
                      src={aluno.foto_url}
                      alt={aluno.nome}
                      sizes="(max-width: 768px) 64px, (max-width: 1280px) 80px, 96px"
                      iconClassName="w-7 h-7 xl:w-9 xl:h-9 text-primary-200"
                    />
                  </div>
                  <div className="flex flex-col justify-center min-w-0">
                    <p className="text-[10px] sm:text-xs text-primary-300 font-semibold uppercase mb-0.5">
                      Nome do Aluno
                    </p>
                    <p className="text-sm sm:text-base xl:text-lg font-bold text-white leading-tight mb-1.5 line-clamp-2">
                      {aluno.nome.toUpperCase()}
                    </p>

                    <p className="text-[10px] sm:text-xs text-primary-300 font-semibold uppercase mb-0.5">
                      Curso
                    </p>
                    <p className="text-xs sm:text-sm font-semibold text-white/90 leading-tight line-clamp-1">
                      {aluno.curso || "Não informado"}
                    </p>
                  </div>
                </div>

                <div className="px-4 pb-4 sm:px-5 sm:pb-5 xl:px-6 xl:pb-6 flex items-end justify-between">
                  <div className="bg-white p-1.5 xl:p-2 rounded-lg shrink-0">
                    <QRCodeSVG
                      value={cardQrValue}
                      size={52}
                      className="w-14 h-14 sm:w-16 sm:h-16 xl:w-20 xl:h-20"
                    />
                  </div>
                  <div className="flex gap-4 text-right">
                    <div>
                      <p className="text-[9px] sm:text-[10px] xl:text-xs text-primary-300 uppercase font-semibold">
                        Matrícula
                      </p>
                      <p className="text-xs sm:text-sm xl:text-base text-white font-bold tracking-wider font-mono">
                        {aluno.matricula}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handlePrintOrDownloadCard()}
                  disabled={loadingPrint || reissuing}
                  className="w-full py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 disabled:cursor-not-allowed text-white font-medium rounded-xl text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
                >
                  {loadingPrint ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Gerando...
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" /> Baixar Carteira
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCardActionError("");
                    setCardActionSuccess("");
                    setConfirmingReissue(true);
                  }}
                  disabled={loadingPrint || reissuing}
                  className="w-full py-2 border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed text-amber-800 font-semibold rounded-xl text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
                >
                  <RefreshCw className="w-4 h-4" /> Reemitir Via
                </button>
              </div>

              {confirmingReissue && (
                <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-2.5">
                  <p>
                    Reemitir via incrementa a versão da carteira e invalida
                    todos os QR Codes impressos anteriores.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleReissueCard()}
                      disabled={reissuing}
                      className="flex-1 py-1.5 px-3 bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      {reissuing ? "Reemitindo..." : "Confirmar Reemissão"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingReissue(false)}
                      disabled={reissuing}
                      className="py-1.5 px-3 bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-medium rounded-lg transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {cardActionError && (
                <div
                  role="alert"
                  className="mt-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{cardActionError}</span>
                </div>
              )}

              {cardActionSuccess && (
                <div
                  role="status"
                  className="mt-3 p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl text-xs flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>{cardActionSuccess}</span>
                </div>
              )}
            </div>

            {/* Certificação Digital / Logs */}
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-3.5 sm:p-4 border-l-4 border-l-primary-500 shrink-0">
              <div className="flex items-center gap-3 mb-3">
                <div className="bg-primary-50 p-2 rounded-xl">
                  <ShieldCheck className="w-5 h-5 text-primary-600" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Certificação Digital
                  </h3>
                  <p className="text-xs text-slate-500">
                    Status de validação em tempo real
                  </p>
                </div>
              </div>
              <button className="w-full py-2 border border-slate-200 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-700 transition-colors flex items-center justify-center gap-2 cursor-pointer">
                <ShieldCheck className="w-4 h-4" /> Ver Logs de Segurança
              </button>
            </div>
          </div>
        </div>
      </div>

      {isPrinting && printedQr && (
        <PrintedCardPdfSheet
          printedQr={printedQr}
          nome={aluno.nome}
          cpf={aluno.cpf}
          tipoVinculo={aluno.tipo_vinculo}
          curso={aluno.curso}
          fotoUrl={aluno.foto_url}
          testId="admin-printed-card-pdf"
        />
      )}
    </>
  );
}
