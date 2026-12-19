// ============================================================================
// Inteligência do editor ST do Studio IEC (puro, testável):
// - diagnósticos de UMA POU pelo mesmo compilador do botão "Compilar"
//   (enxerga as tags globais e os blocos de função do projeto);
// - sugestões de autocompletar (palavras-chave, tipos, variáveis da POU,
//   tags, blocos padrão com parâmetros nomeados, funções padrão);
// - tabela de variáveis declaradas (VAR … END_VAR);
// - valores ao vivo da simulação para o monitoramento online.
// ============================================================================

import { IECCompilerPipeline } from "./iec/compiler/compiler-pipeline";
import { StParser } from "./iec/parser/st-parser";
import type { VarDeclaration } from "./iec/parser/st-ast";
import { STANDARD_FUNCTION_BLOCKS, STANDARD_FUNCTIONS } from "./iec/runtime/standard-library";
import type { CompilerDiagnostic, IndustrialProject } from "./canonical/types";

export const ST_KEYWORDS = [
  "PROGRAM",
  "END_PROGRAM",
  "FUNCTION",
  "END_FUNCTION",
  "FUNCTION_BLOCK",
  "END_FUNCTION_BLOCK",
  "VAR",
  "VAR_INPUT",
  "VAR_OUTPUT",
  "VAR_IN_OUT",
  "VAR_TEMP",
  "CONSTANT",
  "RETAIN",
  "END_VAR",
  "IF",
  "THEN",
  "ELSIF",
  "ELSE",
  "END_IF",
  "CASE",
  "OF",
  "END_CASE",
  "FOR",
  "TO",
  "BY",
  "DO",
  "END_FOR",
  "WHILE",
  "END_WHILE",
  "REPEAT",
  "UNTIL",
  "END_REPEAT",
  "RETURN",
  "EXIT",
  "TRUE",
  "FALSE",
  "AND",
  "OR",
  "XOR",
  "NOT",
  "MOD",
] as const;

export const ST_TYPES = [
  "BOOL",
  "BYTE",
  "WORD",
  "DWORD",
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "REAL",
  "LREAL",
  "TIME",
  "STRING",
] as const;

export type StCompletionKind =
  "keyword" | "type" | "variable" | "tag" | "functionBlock" | "function" | "pou";

export interface StCompletionItem {
  label: string;
  kind: StCompletionKind;
  detail: string;
  /** Texto inserido; com `isSnippet`, usa a sintaxe de snippet do editor (${1:…}). */
  insertText: string;
  isSnippet: boolean;
}

/** Diagnósticos de uma POU, calculados pelo compilador do projeto inteiro. */
export function diagnosePou(project: IndustrialProject, pouId: string): CompilerDiagnostic[] {
  const res = IECCompilerPipeline.compile(project);
  return res.compilationResult.diagnostics.filter((d) => d.pouId === pouId);
}

export interface DeclaredVariable {
  name: string;
  dataType: string;
  section: string;
  initialValue: string | null;
  line: number;
}

function exprText(decl: VarDeclaration): string | null {
  const init = decl.initialValue as unknown;
  if (init === undefined || init === null) return null;
  if (typeof init === "object" && "value" in init) {
    const v = (init as { value: unknown }).value;
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    if (typeof v === "number" || typeof v === "string") return String(v);
  }
  return "(expressão)";
}

/** Variáveis declaradas na POU (vazio se o texto não puder ser lido). */
export function declaredVariables(source: string): DeclaredVariable[] {
  const res = new StParser(source).parse();
  if (!res.ast) return scanDeclarations(source);
  const list: DeclaredVariable[] = [];
  for (const block of res.ast.varBlocks) {
    for (const d of block.declarations) {
      list.push({
        name: d.name,
        dataType: d.dataType,
        section: block.scope,
        initialValue: exprText(d),
        line: d.loc?.line ?? 0,
      });
    }
  }
  return list;
}

/** Leitura tolerante (texto com erro de sintaxe enquanto o usuário digita). */
function scanDeclarations(source: string): DeclaredVariable[] {
  const list: DeclaredVariable[] = [];
  let section: string | null = null;
  source.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw
      .replace(/\(\*.*?\*\)/g, "")
      .replace(/\/\/.*$/, "")
      .trim();
    const open = /^(VAR(?:_INPUT|_OUTPUT|_IN_OUT|_TEMP|_GLOBAL)?)\b/i.exec(line);
    if (open) {
      section = open[1].toUpperCase();
      return;
    }
    if (/^END_VAR\b/i.test(line)) {
      section = null;
      return;
    }
    if (!section) return;
    const m = /^([A-Za-z_]\w*)\s*(?:AT\s+%\S+\s*)?:\s*([A-Za-z_]\w*)\s*(?::=\s*([^;]+))?;?/i.exec(
      line,
    );
    if (m) {
      list.push({
        name: m[1],
        dataType: m[2].toUpperCase(),
        section,
        initialValue: m[3]?.trim() ?? null,
        line: idx + 1,
      });
    }
  });
  return list;
}

const fbSnippet = (name: string): string => {
  const fb = STANDARD_FUNCTION_BLOCKS[name];
  if (!fb) return name;
  let i = 1;
  const ins = fb.inputs.map(
    (p) =>
      `${p.name} := \${${i++}:${p.name === "PT" ? "T#1s" : p.dataType === "BOOL" ? "FALSE" : "0"}}`,
  );
  return `(${ins.join(", ")})`;
};

/**
 * Sugestões para o texto `source`. Com `afterDot` (nome digitado antes do
 * ponto), devolve só os pinos do bloco daquela instância.
 */
export function stCompletions(
  project: IndustrialProject,
  source: string,
  afterDot?: string,
): StCompletionItem[] {
  const vars = declaredVariables(source);
  if (afterDot) {
    const inst = vars.find((v) => v.name.toLowerCase() === afterDot.toLowerCase());
    const fb = inst ? STANDARD_FUNCTION_BLOCKS[inst.dataType.toUpperCase()] : undefined;
    if (!fb) return [];
    return [...fb.inputs, ...fb.outputs].map((p) => ({
      label: p.name,
      kind: "variable" as const,
      detail: `${p.dataType} — ${p.description}`,
      insertText: p.name,
      isSnippet: false,
    }));
  }
  const items: StCompletionItem[] = [];
  for (const k of ST_KEYWORDS) {
    items.push({
      label: k,
      kind: "keyword",
      detail: "Palavra-chave",
      insertText: k,
      isSnippet: false,
    });
  }
  for (const t of ST_TYPES) {
    items.push({
      label: t,
      kind: "type",
      detail: "Tipo elementar",
      insertText: t,
      isSnippet: false,
    });
  }
  for (const v of vars) {
    const fb = STANDARD_FUNCTION_BLOCKS[v.dataType.toUpperCase()];
    items.push({
      label: v.name,
      kind: "variable",
      detail: `${v.section} · ${v.dataType}`,
      insertText: fb ? `${v.name}${fbSnippet(fb.name)};` : v.name,
      isSnippet: Boolean(fb),
    });
  }
  for (const t of project.tags) {
    items.push({
      label: t.name,
      kind: "tag",
      detail: `Tag global · ${t.dataType}${t.description ? ` — ${t.description}` : ""}`,
      insertText: t.name,
      isSnippet: false,
    });
  }
  for (const fb of Object.values(STANDARD_FUNCTION_BLOCKS)) {
    items.push({
      label: fb.name,
      kind: "functionBlock",
      detail: `Bloco padrão — ${fb.description}`,
      insertText: fb.name,
      isSnippet: false,
    });
  }
  for (const fn of Object.values(STANDARD_FUNCTIONS)) {
    let i = 1;
    const args = fn.signature
      .slice(fn.signature.indexOf("(") + 1, fn.signature.lastIndexOf(")"))
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean)
      .map((a) => `\${${i++}:${a}}`);
    items.push({
      label: fn.name,
      kind: "function",
      detail: `${fn.signature} — ${fn.description}`,
      insertText: `${fn.name}(${args.join(", ")})`,
      isSnippet: true,
    });
  }
  for (const p of project.pous) {
    if (p.pouType === "FUNCTION_BLOCK" || p.pouType === "FUNCTION") {
      items.push({
        label: p.name,
        kind: "pou",
        detail: p.pouType === "FUNCTION_BLOCK" ? "Bloco de função do projeto" : "Função do projeto",
        insertText: p.name,
        isSnippet: false,
      });
    }
  }
  return items;
}

export interface MonitoredValue {
  name: string;
  value: boolean | number | string | null;
}

/**
 * Valores atuais da simulação para a POU `pouName`: variáveis locais e,
 * depois, as tags globais usadas. Sem simulação → lista vazia.
 */
export function monitoredValues(
  locals: Record<string, unknown> | undefined,
  globals: Record<string, unknown> | undefined,
  tagNames: string[],
): MonitoredValue[] {
  const out: MonitoredValue[] = [];
  const norm = (v: unknown): boolean | number | string | null =>
    typeof v === "boolean" || typeof v === "number" || typeof v === "string" ? v : null;
  if (locals) {
    for (const [k, v] of Object.entries(locals)) {
      if (k.startsWith("_loop_") || k.startsWith("__")) continue;
      out.push({ name: k, value: norm(v) });
    }
  }
  if (globals) {
    for (const name of tagNames) {
      const key = Object.keys(globals).find((g) => g.toLowerCase() === name.toLowerCase());
      if (key !== undefined) out.push({ name, value: norm(globals[key]) });
    }
  }
  return out;
}
