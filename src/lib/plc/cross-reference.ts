/**
 * Referência cruzada do CLP: onde cada variável é usada nos blocos (Ladder
 * gravado no bloco e texto ST). Procura pelo NOME (sem diferenciar
 * maiúsculas, como a IEC) e pelo ENDEREÇO direto. Puro.
 */
import type { LadderCellKind, LadderRung } from "@/lib/ladder/types";
import { formatAddress, parseAddress } from "./io-addressing";
import type { PlcProgramBlock, PlcProject, PlcVariable } from "./types";

export interface VariableUsageRef {
  blockId: string;
  block: string;
  /** "Rede 3" (Ladder) ou "linha 12" (ST). */
  where: string;
  access: "leitura" | "escrita";
}

const WRITE_KINDS = new Set<LadderCellKind>([
  "OTE",
  "OTL",
  "OTU",
  "NEG_COIL",
  "SR",
  "RS",
  "MOVE",
  "ADD",
  "SUB",
  "MUL",
  "DIV",
  "MOD",
]);

function isRung(x: unknown): x is LadderRung {
  return typeof x === "object" && x !== null && Array.isArray((x as { cells?: unknown }).cells);
}

function sameRef(operand: string, keys: Set<string>): boolean {
  const o = operand.trim();
  if (!o) return false;
  if (keys.has(o.toUpperCase())) return true;
  const p = parseAddress(o);
  return p !== null && keys.has(formatAddress(p));
}

/** Remove comentários ST (`// …` e `(* … *)`) preservando as quebras de linha. */
function stripStComments(code: string): string {
  return code
    .replace(/\(\*[\s\S]*?\*\)/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "")
    .replace(/'[^'\n]*'/g, (m) => " ".repeat(m.length));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\%]/g, "\\$&");
}

function blockLabel(b: PlcProgramBlock): string {
  return `${b.type}${b.number} ${b.name}`;
}

export function variableUsages(project: PlcProject, v: PlcVariable): VariableUsageRef[] {
  const keys = new Set<string>();
  if (v.name.trim()) keys.add(v.name.trim().toUpperCase());
  const addr = v.address ? parseAddress(v.address) : null;
  if (addr) keys.add(formatAddress(addr));
  if (keys.size === 0) return [];
  const refs: VariableUsageRef[] = [];

  for (const b of project.programBlocks) {
    const rungs = (b.ladder?.rungs ?? []).filter(isRung);
    rungs.forEach((rung, i) => {
      let read = false;
      let write = false;
      for (const row of rung.cells) {
        for (const cell of row ?? []) {
          if (!cell || !sameRef(cell.operand ?? "", keys)) continue;
          if (WRITE_KINDS.has(cell.kind)) write = true;
          else read = true;
        }
      }
      const where = `Rede ${i + 1}${rung.label ? ` (${rung.label})` : ""}`;
      if (write) refs.push({ blockId: b.id, block: blockLabel(b), where, access: "escrita" });
      if (read) refs.push({ blockId: b.id, block: blockLabel(b), where, access: "leitura" });
    });

    if (b.language === "st" && b.code) {
      const lines = stripStComments(b.code).split("\n");
      const names = [...keys].map((k) =>
        k.startsWith("%") ? escapeRe(k) : `(?<![A-Za-z0-9_])${escapeRe(k)}(?![A-Za-z0-9_])`,
      );
      const re = new RegExp(names.join("|"), "i");
      lines.forEach((line, i) => {
        const m = re.exec(line);
        if (!m) return;
        const after = line.slice(m.index + m[0].length);
        const write = /^\s*:=/.test(after);
        refs.push({
          blockId: b.id,
          block: blockLabel(b),
          where: `linha ${i + 1}`,
          access: write ? "escrita" : "leitura",
        });
      });
    }
  }
  return refs;
}

/** Variáveis escritas em mais de um lugar (bobina dupla / atribuição dupla). */
export function multipleWriters(
  project: PlcProject,
): { variable: PlcVariable; refs: VariableUsageRef[] }[] {
  const out: { variable: PlcVariable; refs: VariableUsageRef[] }[] = [];
  for (const v of project.variables) {
    const writes = variableUsages(project, v).filter((r) => r.access === "escrita");
    if (writes.length > 1) out.push({ variable: v, refs: writes });
  }
  return out;
}
