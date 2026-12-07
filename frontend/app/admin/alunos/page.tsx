"use client";

import Link from "next/link";
import { useState, useEffect, useRef, useCallback } from "react";
import { PessoaPhoto } from "@/components/ui/PessoaPhoto";
import { getApiBaseUrl, performLogout } from "@/services/auth";
import {
  Search,
  Edit,
  Users,
  CheckCircle,
  XCircle,
  Loader2,
  AlertCircle,
  Upload,
  X,
} from "lucide-react";

interface Pessoa {
  id: number;
  matricula: string;
  nome: string;
  cpf: string;
  tipo_vinculo: string;
  curso?: string;
  status_matricula?: string;
  status: boolean;
  foto_url?: string;
  email?: string;
}

interface NotificacaoImportacao {
  tipo: "sucesso" | "erro";
  titulo: string;
  mensagem: string;
}

function validateCsvFile(file: File): string | null {
  if (!file.name.toLowerCase().endsWith(".csv")) {
    return "Formato inválido. Selecione um arquivo .csv.";
  }

  if (file.size === 0) {
    return "O arquivo CSV selecionado está vazio.";
  }

  return null;
}

function extractUploadErrorMessage(
  status: number,
  errorData: { detail?: unknown } | null
): string {
  if (typeof errorData?.detail === "string" && errorData.detail.trim()) {
    return errorData.detail;
  }

  if (Array.isArray(errorData?.detail) && errorData.detail.length > 0) {
    return errorData.detail
      .map((item: { msg?: string } | string) =>
        typeof item === "string" ? item : item?.msg || "Dados inválidos."
      )
      .join(" ");
  }

  if (status === 403) {
    return "Permissão negada para importar alunos.";
  }

  return `Erro ao importar arquivo CSV (${status}).`;
}

interface FetchAlunosResult {
  alunos: Pessoa[];
  unauthorized?: boolean;
}

async function requestAlunos(): Promise<FetchAlunosResult> {
  const apiBaseUrl = getApiBaseUrl();
  const token = localStorage.getItem("token");
  const res = await fetch(`${apiBaseUrl}/api/v1/pessoas`, {
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (res.status === 401) {
    return { alunos: [], unauthorized: true };
  }

  if (res.status === 403) {
    throw new Error("Permissão negada para consultar a listagem cadastral.");
  }

  if (!res.ok) {
    throw new Error(`Erro ao carregar dados: ${res.status}`);
  }

  const data = (await res.json()) as Pessoa[];
  return {
    alunos: data.filter((p: Pessoa) => p.tipo_vinculo === "ALUNO"),
  };
}

export default function ListaAlunosPage() {
  const [alunos, setAlunos] = useState<Pessoa[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [importando, setImportando] = useState(false);
  const [notificacao, setNotificacao] = useState<NotificacaoImportacao | null>(
    null
  );

  // --- ESTADO DA BUSCA E DA PAGINAÇÃO ---
  const [busca, setBusca] = useState("");
  const [paginaAtual, setPaginaAtual] = useState(1);
  const itensPorPagina = 10;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isMountedRef = useRef(true);
  const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshAlunos = useCallback(async () => {
    try {
      const result = await requestAlunos();
      if (result.unauthorized) {
        performLogout();
        return;
      }
      if (isMountedRef.current) {
        setAlunos(result.alunos);
        setErro(null);
      }
    } catch {
      // Atualização silenciosa em background preserva a listagem atual em caso de falha transitória
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;

    const loadInitialAlunos = async () => {
      try {
        const result = await requestAlunos();
        if (result.unauthorized) {
          performLogout();
          return;
        }
        if (isMountedRef.current) {
          setAlunos(result.alunos);
          setErro(null);
        }
      } catch (error) {
        if (isMountedRef.current) {
          setErro(error instanceof Error ? error.message : "Erro desconhecido");
        }
      } finally {
        if (isMountedRef.current) {
          setCarregando(false);
        }
      }
    };

    void loadInitialAlunos();

    return () => {
      isMountedRef.current = false;
      if (refreshTimeoutRef.current) {
        clearTimeout(refreshTimeoutRef.current);
        refreshTimeoutRef.current = null;
      }
    };
  }, []);

  const handleAbrirSeletorCsv = () => {
    if (importando) return;
    fileInputRef.current?.click();
  };

  const handleCsvSelecionado = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const erroValidacao = validateCsvFile(file);
    if (erroValidacao) {
      setNotificacao({
        tipo: "erro",
        titulo: "Arquivo inválido",
        mensagem: erroValidacao,
      });
      return;
    }

    try {
      setImportando(true);
      setNotificacao(null);

      const apiBaseUrl = getApiBaseUrl();
      const token = localStorage.getItem("token");
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch(`${apiBaseUrl}/api/v1/pessoas/upload`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: formData,
      });

      if (res.status === 401) {
        performLogout();
        return;
      }

      const data = (await res.json().catch(() => null)) as {
        message?: unknown;
        detail?: unknown;
      } | null;

      if (!res.ok) {
        throw new Error(extractUploadErrorMessage(res.status, data));
      }

      if (isMountedRef.current) {
        const mensagemSucesso =
          typeof data?.message === "string" && data.message.trim()
            ? data.message
            : "Upload recebido e processamento iniciado em background.";

        setNotificacao({
          tipo: "sucesso",
          titulo: "Importação iniciada",
          mensagem: mensagemSucesso,
        });

        if (refreshTimeoutRef.current) {
          clearTimeout(refreshTimeoutRef.current);
        }
        refreshTimeoutRef.current = setTimeout(() => {
          refreshTimeoutRef.current = null;
          void refreshAlunos();
        }, 1500);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setNotificacao({
          tipo: "erro",
          titulo: "Erro na importação",
          mensagem:
            error instanceof Error
              ? error.message
              : "Erro inesperado ao enviar o arquivo CSV.",
        });
      }
    } finally {
      if (isMountedRef.current) {
        setImportando(false);
      }
    }
  };

  // --- LÓGICA DE FILTRAGEM ---
  const alunosFiltrados = alunos.filter(
    (aluno) =>
      aluno.nome.toLowerCase().includes(busca.toLowerCase()) ||
      aluno.matricula.includes(busca)
  );

  // --- LÓGICA DE PAGINAÇÃO ---
  const totalPaginas = Math.ceil(alunosFiltrados.length / itensPorPagina);
  const indiceUltimoItem = paginaAtual * itensPorPagina;
  const indicePrimeiroItem = indiceUltimoItem - itensPorPagina;
  const alunosPaginados = alunosFiltrados.slice(
    indicePrimeiroItem,
    indiceUltimoItem
  );

  if (carregando) {
    return (
      <div className="flex-1 min-h-[50vh] flex flex-col items-center justify-center gap-4 text-slate-500">
        <Loader2 className="w-8 h-8 text-primary-600 animate-spin" />
        <p className="font-medium text-sm">
          Carregando dados dos alunos do banco...
        </p>
      </div>
    );
  }

  if (erro) {
    return (
      <div className="p-4 md:p-6 max-w-6xl mx-auto w-full">
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 flex flex-col items-center text-center gap-4">
          <AlertCircle className="w-10 h-10 text-rose-500" />
          <div>
            <h3 className="text-lg font-bold text-slate-900 mb-1">
              Erro de Conexão
            </h3>
            <p className="text-sm text-slate-600">{erro}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col w-full max-w-[1600px] mx-auto p-3 sm:p-4 lg:p-6 gap-3 sm:gap-4 min-h-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
            Gestão de Alunos
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Gira os estudantes, matrículas e credenciais de acesso.
          </p>
        </div>

        <div className="flex items-center">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleCsvSelecionado}
            aria-label="Selecionar arquivo CSV de alunos"
            className="hidden"
          />
          <button
            type="button"
            onClick={handleAbrirSeletorCsv}
            disabled={importando}
            className="w-full md:w-auto inline-flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 disabled:opacity-70 disabled:cursor-not-allowed text-white font-semibold px-4 py-2.5 rounded-xl text-sm shadow-sm transition-colors cursor-pointer"
          >
            {importando ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            {importando ? "Importando..." : "Importar CSV"}
          </button>
        </div>
      </div>

      {notificacao && (
        <div
          role={notificacao.tipo === "erro" ? "alert" : "status"}
          className={`rounded-2xl border p-4 flex items-start gap-3 shadow-sm ${
            notificacao.tipo === "sucesso"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-rose-50 border-rose-200 text-rose-900"
          }`}
        >
          {notificacao.tipo === "sucesso" ? (
            <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold">{notificacao.titulo}</p>
            <p className="text-xs mt-0.5 opacity-90">{notificacao.mensagem}</p>
          </div>
          <button
            type="button"
            onClick={() => setNotificacao(null)}
            aria-label="Fechar notificação"
            className="p-1 rounded-lg hover:bg-black/5 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Cards de Estatísticas */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4 shrink-0">
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-2.5 sm:gap-4 min-w-0">
          <div className="p-2 sm:p-2.5 bg-blue-50 text-blue-600 rounded-xl shrink-0">
            <Users className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
              Total de Alunos
            </p>
            <h3 className="text-lg sm:text-2xl font-bold text-slate-900">
              {alunos.length}
            </h3>
          </div>
        </div>
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-2.5 sm:gap-4 min-w-0">
          <div className="p-2 sm:p-2.5 bg-emerald-50 text-emerald-600 rounded-xl shrink-0">
            <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
              Matrículas Ativas
            </p>
            <h3 className="text-lg sm:text-2xl font-bold text-slate-900">
              {
                alunos.filter(
                  (a) =>
                    a.status_matricula !== "Evadido" &&
                    a.status_matricula !== "Trancado"
                ).length
              }
            </h3>
          </div>
        </div>
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-2.5 sm:gap-4 min-w-0">
          <div className="p-2 sm:p-2.5 bg-rose-50 text-rose-600 rounded-xl shrink-0">
            <XCircle className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
              Evadidos/Trancados
            </p>
            <h3 className="text-lg sm:text-2xl font-bold text-slate-900">
              {
                alunos.filter(
                  (a) =>
                    a.status_matricula === "Evadido" ||
                    a.status_matricula === "Trancado"
                ).length
              }
            </h3>
          </div>
        </div>
      </div>

      {/* Barra de Pesquisa */}
      <div className="bg-white px-3.5 py-2.5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-2.5 shrink-0">
        <Search className="w-4 h-4 sm:w-5 sm:h-5 text-slate-400 shrink-0" />
        <input
          type="text"
          aria-label="Pesquisar por nome ou matrícula"
          placeholder="Pesquisar por nome ou matrícula..."
          value={busca}
          onChange={(e) => {
            setBusca(e.target.value);
            setPaginaAtual(1); // Retorna para a página 1 ao pesquisar
          }}
          className="w-full bg-transparent border-none focus:outline-none text-sm font-medium text-slate-700 placeholder:text-slate-400"
        />
      </div>

      {/* Tabela de Alunos e Rodapé de Paginação */}
      <div className="flex-1 min-h-0 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="flex-1 min-h-0 overflow-x-auto overflow-y-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-200 sticky top-0 z-10">
              <tr>
                <th className="px-3 sm:px-4 lg:px-5 py-2.5">Aluno</th>
                <th className="hidden sm:table-cell px-3 sm:px-4 lg:px-5 py-2.5">
                  Matrícula / CPF
                </th>
                <th className="hidden lg:table-cell px-3 sm:px-4 lg:px-5 py-2.5">
                  Curso
                </th>
                <th className="hidden md:table-cell px-3 sm:px-4 lg:px-5 py-2.5">
                  Status
                </th>
                <th className="px-3 sm:px-4 lg:px-5 py-2.5 text-right">
                  Ações
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {alunosPaginados.length > 0 ? (
                alunosPaginados.map((aluno) => (
                  <tr
                    key={aluno.id}
                    className="hover:bg-slate-50/50 transition-colors"
                  >
                    <td className="px-3 sm:px-4 lg:px-5 py-2 lg:py-2.5">
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <div className="relative w-8 h-8 sm:w-9 sm:h-9 rounded-full overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                          <PessoaPhoto
                            src={aluno.foto_url}
                            alt={aluno.nome}
                            sizes="36px"
                          />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <Link
                            href={`/admin/aluno/${aluno.matricula}`}
                            className="font-semibold text-slate-900 hover:text-primary-600 hover:underline transition-colors truncate"
                          >
                            {aluno.nome}
                          </Link>
                          <p className="text-xs text-slate-500 truncate">
                            {aluno.email}
                          </p>
                          <p className="text-[11px] font-mono text-slate-400 sm:hidden">
                            {aluno.matricula}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell px-3 sm:px-4 lg:px-5 py-2 lg:py-2.5">
                      <p className="font-medium text-slate-700 font-mono text-xs sm:text-sm">
                        {aluno.matricula}
                      </p>
                      <p className="text-xs text-slate-500">{aluno.cpf}</p>
                    </td>
                    <td className="hidden lg:table-cell px-3 sm:px-4 lg:px-5 py-2 lg:py-2.5">
                      <p className="text-slate-700 font-medium">
                        {aluno.curso || "Não informado"}
                      </p>
                    </td>
                    <td className="hidden md:table-cell px-3 sm:px-4 lg:px-5 py-2 lg:py-2.5">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          aluno.status_matricula === "Ativo"
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-amber-50 text-amber-700 border border-amber-200"
                        }`}
                      >
                        {aluno.status_matricula || "Ativo"}
                      </span>
                    </td>
                    <td className="px-3 sm:px-4 lg:px-5 py-2 lg:py-2.5 text-right">
                      <Link
                        href={`/admin/editar/${aluno.matricula}`}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-primary-600 hover:bg-primary-50 transition-colors"
                        aria-label={`Editar ${aluno.nome}`}
                        title="Editar Aluno"
                      >
                        <Edit className="w-4 h-4" />
                      </Link>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={5}
                    className="px-6 py-10 text-center text-slate-500"
                  >
                    Nenhum aluno encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Rodapé de Paginação Funcional */}
        <div className="px-4 py-2.5 bg-slate-50/50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs md:text-sm text-slate-500 shrink-0">
          <span>
            Mostrando{" "}
            <span className="font-medium text-slate-700">
              {alunosFiltrados.length > 0 ? indicePrimeiroItem + 1 : 0} -{" "}
              {Math.min(indiceUltimoItem, alunosFiltrados.length)}
            </span>{" "}
            de{" "}
            <span className="font-medium text-slate-700">
              {alunosFiltrados.length}
            </span>{" "}
            resultados filtrados
          </span>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setPaginaAtual((prev) => Math.max(prev - 1, 1))}
              disabled={paginaAtual === 1 || carregando}
              className="px-3 py-1.5 border border-slate-200 rounded-xl bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium transition-colors"
            >
              Anterior
            </button>
            <span className="text-xs font-medium text-slate-600">
              Página {paginaAtual} de {totalPaginas || 1}
            </span>
            <button
              onClick={() =>
                setPaginaAtual((prev) => Math.min(prev + 1, totalPaginas))
              }
              disabled={
                paginaAtual === totalPaginas || totalPaginas === 0 || carregando
              }
              className="px-3 py-1.5 border border-slate-200 rounded-xl bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium transition-colors"
            >
              Próximo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
