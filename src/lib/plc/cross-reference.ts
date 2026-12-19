/**
 * Referência cruzada do CLP: onde cada variável é usada nos blocos (Ladder
 * gravado no bloco, texto ST) e nas páginas FBD do FB Electric Studio (pelos
 * símbolos de E/S dos blocos). Procura pelo NOME (sem diferenciar
 * maiúsculas, como a IEC) e pelo ENDEREÇO direto. Puro.
 */
import type { CompactProgramModel } from "@/lib/compact-studio/domain/types";
import { plcBlockPageId } from "@/lib/compact-studio/integration/plc-block-pages";
import type { LadderCellKind, LadderRung } from "@/lib/ladder/types";
import { formatAddress, parseAddress } from "./io-addressing";
import type { PlcProgramBlock, PlcProject, PlcVariable } from "./types";

export interface VariableUsageRef {
  blockId: string;
  block: string;
  /** "Rede 3" (Ladder), "linha 12" (ST) ou "bloco B1 (OUTPUT_QO)" (FBD). */
  where: string;
  access: "leitura" | "escrita";
  /** Origem FBD: página do FB Electric Studio onde o uso está. */
  studioPageId?: string;
}

/** Bloco do CLP dono da página do Studio (`plc-<id>`), se houver. */
function pageBlockId(project: PlcProject, pageId: string): PlcProgramBlock | undefined {
  return project.programBlocks.find((b) => plcBlockPageId(b.id) === pageId);
}

/** Usos nas páginas FBD do FB Electric Studio (símbolo de E/S do bloco ou endereço do parâmetro). */
function studioUsages(
  project: PlcProject,
  studio: CompactProgramModel,
  keys: Set<string>,
): VariableUsageRef[] {
  const refs: VariableUsageRef[] = [];
  const symbols = new Map(studio.ioSymbols.map((s) => [s.id, s]));
  const pages = new Map(studio.pages.map((p) => [p.id, p]));
  const incoming = new Set(studio.connections.map((c) => c.toNodeId));
  const outgoing = new Set(studio.connections.map((c) => c.fromNodeId));
  for (const node of studio.nodes) {
    const sym = node.ioSymbolId ? symbols.get(node.ioSymbolId) : undefined;
    const candidates = [
      sym?.symbolicName,
      sym?.address,
      typeof node.params.address === "string" ? node.params.address : undefined,
    ].filter((c): c is string => typeof c === "string" && c.trim() !== "");
    if (!candidates.some((c) => sameRef(c, keys))) continue;
    const page = pages.get(node.pageId);
    const owner = pageBlockId(project, node.pageId);
    const block = owner ? blockLabel(owner) : `FB Studio · ${page?.name ?? node.pageId}`;
    const where = `bloco ${node.instanceName} (${node.blockType})`;
    const base = { blockId: owner?.id ?? "", block, where, studioPageId: node.pageId };
    const write = node.blockType.startsWith("OUTPUT_") || incoming.has(node.id);
    const read = node.blockType.startsWith("INPUT_") || outgoing.has(node.id) || !write;
    if (write) refs.push({ ...base, access: "escrita" });
    if (read) refs.push({ ...base, access: "leitura" });
  }
  return refs;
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

export function variableUsages(
  project: PlcProject,
  v: PlcVariable,
  studio?: CompactProgramModel | null,
): VariableUsageRef[] {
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
  if (studio) refs.push(...studioUsages(project, studio, keys));
  return refs;
}

/** Variáveis escritas em mais de um lugar (bobina dupla / atribuição dupla). */
export function multipleWriters(
  project: PlcProject,
  studio?: CompactProgramModel | null,
): { variable: PlcVariable; refs: VariableUsageRef[] }[] {
  const out: { variable: PlcVariable; refs: VariableUsageRef[] }[] = [];
  for (const v of project.variables) {
    const writes = variableUsages(project, v, studio).filter((r) => r.access === "escrita");
    if (writes.length > 1) out.push({ variable: v, refs: writes });
  }
  return out;
}
