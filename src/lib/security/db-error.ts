// Tratamento central de erros do banco (Postgres/PostgREST via Supabase).
//
// Mensagem crua do Postgres revela tabela, coluna, constraint, policy e às
// vezes valores ("duplicate key value violates unique constraint
// \"tenant_memberships_pkey\""). Ela vai para o LOG do servidor (mascarada) e o
// cliente recebe só: o código da operação + uma frase genérica pela classe do
// erro. A exceção é a mensagem levantada de propósito por funções nossas
// (`RAISE EXCEPTION` → SQLSTATE P0001): ela é texto de domínio (ex.: limite do
// plano) e segue para o usuário, com tamanho limitado e dados sensíveis
// mascarados.
import { captureException, maskSensitiveString } from "@/lib/error-capture";

/** Formato comum de `PostgrestError`/`AuthError`/erro de RPC. */
export interface DbErrorLike {
  readonly code?: string | null;
  readonly message?: string | null;
  readonly details?: string | null;
  readonly hint?: string | null;
}

export type DbErrorKind =
  | "PERMISSION_DENIED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID_REFERENCE"
  | "INVALID_DATA"
  | "BUSINESS_RULE"
  | "UNAVAILABLE"
  | "UNKNOWN";

const PUBLIC_MESSAGE: Readonly<Record<DbErrorKind, string>> = {
  PERMISSION_DENIED: "sem permissão para esta operação",
  NOT_FOUND: "registro não encontrado",
  CONFLICT: "registro já existe ou foi alterado por outra sessão",
  INVALID_REFERENCE: "registro relacionado inexistente ou em uso",
  INVALID_DATA: "dados recusados pelo banco",
  BUSINESS_RULE: "operação recusada",
  UNAVAILABLE: "banco de dados indisponível no momento; tente novamente",
  UNKNOWN: "falha ao acessar o banco de dados",
};

/** Mensagem de domínio (P0001) que pode seguir ao usuário: no máximo isto. */
const MAX_BUSINESS_MESSAGE = 200;

/** Classe do erro pelo SQLSTATE / código do PostgREST. */
export function classifyDbError(err: DbErrorLike | null | undefined): DbErrorKind {
  const code = (err?.code ?? "").trim();
  if (code === "42501" || code === "PGRST301" || code === "PGRST302") return "PERMISSION_DENIED";
  if (code === "PGRST116" || code === "PGRST205") return "NOT_FOUND";
  if (code === "23505" || code === "40001") return "CONFLICT";
  if (code === "23503") return "INVALID_REFERENCE";
  if (code === "P0001") return "BUSINESS_RULE";
  if (/^(22|23)/.test(code) || code === "PGRST204") return "INVALID_DATA";
  if (/^(08|53|57)/.test(code) || code === "PGRST000" || code === "PGRST001") return "UNAVAILABLE";
  return "UNKNOWN";
}

/** Erro já seguro para o cliente; guarda a classe e o SQLSTATE para o servidor. */
export class DatabaseOperationError extends Error {
  readonly operation: string;
  readonly kind: DbErrorKind;
  readonly dbCode: string | null;

  constructor(operation: string, kind: DbErrorKind, publicMessage: string, dbCode: string | null) {
    super(`${operation}: ${publicMessage}`);
    this.name = "DatabaseOperationError";
    this.operation = operation;
    this.kind = kind;
    this.dbCode = dbCode;
  }
}

function sanitizeOperation(operation: string): string {
  const cleaned = operation
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : "db_operation";
}

/**
 * Converte um erro do banco em `DatabaseOperationError` sem vazar detalhes.
 * Registra no log do servidor a mensagem original mascarada.
 *
 * @param operation Código ou frase curta da operação (aparece ao usuário).
 * @param err Erro devolvido pelo Supabase (`{ code, message, details, hint }`).
 */
export function dbError(
  operation: string,
  err: DbErrorLike | null | undefined,
): DatabaseOperationError {
  const op = sanitizeOperation(operation);
  const kind = classifyDbError(err);
  const dbCode = err?.code ? String(err.code).slice(0, 16) : null;
  const rawMessage = maskSensitiveString(String(err?.message ?? "")).slice(0, 500);

  console.error(
    JSON.stringify({
      level: "ERROR",
      event: "db_error",
      operation: op,
      kind,
      code: dbCode,
      message: rawMessage,
      details: err?.details ? maskSensitiveString(String(err.details)).slice(0, 500) : undefined,
      hint: err?.hint ? maskSensitiveString(String(err.hint)).slice(0, 200) : undefined,
    }),
  );

  // Só o inesperado vai ao Sentry: negação de RLS, conflito e regra de negócio
  // são respostas normais do banco e virariam ruído.
  if (kind === "UNAVAILABLE" || kind === "UNKNOWN") {
    captureException(new Error(`db_error ${op}: ${kind}`), {
      source: "db_error",
      operation: op,
      kind,
      code: dbCode,
    });
  }

  let publicMessage = PUBLIC_MESSAGE[kind];
  if (kind === "BUSINESS_RULE") {
    const business = rawMessage.replace(/\s+/g, " ").trim().slice(0, MAX_BUSINESS_MESSAGE);
    if (business.length > 0) publicMessage = business;
  }
  return new DatabaseOperationError(op, kind, publicMessage, dbCode);
}

/** Igual a `dbError`, para funções que devolvem `{ ok: false, error }` em vez de lançar. */
export function dbErrorMessage(operation: string, err: DbErrorLike | null | undefined): string {
  return dbError(operation, err).message;
}
