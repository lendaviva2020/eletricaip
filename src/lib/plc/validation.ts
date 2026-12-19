/**
 * Verificação do projeto de CLP (variáveis, endereços, blocos, rack) —
 * puro. Mensagens em pt-BR; cada achado aponta o item para a UI.
 */
import {
  computeRackIo,
  formatAddress,
  hardwareChannelMap,
  memoryBytes,
  parseAddress,
  sizesForType,
} from "./io-addressing";
import { validateRack } from "./rack-validation";
import type { PlcProgramBlock, PlcProject, PlcVariable } from "./types";

export type PlcIssueTarget =
  { kind: "variable"; id: string } | { kind: "block"; id: string } | { kind: "rack" };

export interface PlcIssue {
  level: "error" | "warning";
  code: string;
  message: string;
  target: PlcIssueTarget;
}

/** Palavras reservadas IEC 61131-3 mais comuns (não podem ser identificadores). */
const RESERVED = new Set(
  [
    "AND",
    "OR",
    "XOR",
    "NOT",
    "MOD",
    "IF",
    "THEN",
    "ELSE",
    "ELSIF",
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
    "EXIT",
    "RETURN",
    "VAR",
    "END_VAR",
    "VAR_INPUT",
    "VAR_OUTPUT",
    "VAR_IN_OUT",
    "VAR_GLOBAL",
    "CONSTANT",
    "RETAIN",
    "PROGRAM",
    "END_PROGRAM",
    "FUNCTION",
    "END_FUNCTION",
    "FUNCTION_BLOCK",
    "END_FUNCTION_BLOCK",
    "TRUE",
    "FALSE",
    "BOOL",
    "BYTE",
    "WORD",
    "DWORD",
    "INT",
    "DINT",
    "REAL",
    "TIME",
    "STRING",
    "AT",
    "TON",
    "TOF",
    "TP",
    "CTU",
    "CTD",
  ].map((s) => s.toUpperCase()),
);

/** Identificador IEC 61131-3: letra ou "_", sem "__" e sem terminar em "_". */
export function isIecIdentifier(name: string): boolean {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return false;
  if (name.includes("__") || name.endsWith("_")) return false;
  return !RESERVED.has(name.toUpperCase());
}

export type InitialValueParse =
  { ok: true; value: PlcVariable["initialValue"] } | { ok: false; message: string };

const INT_RANGE: Record<string, [number, number]> = {
  BYTE: [0, 255],
  WORD: [0, 65535],
  DWORD: [0, 4294967295],
  INT: [-32768, 32767],
  DINT: [-2147483648, 2147483647],
};

/** Converte o texto digitado no valor inicial do tipo. Vazio = sem valor. */
export function parseInitialValue(type: PlcVariable["type"], raw: string): InitialValueParse {
  const s = raw.trim();
  if (s === "") return { ok: true, value: undefined };
  if (type === "BOOL") {
    const u = s.toUpperCase();
    if (u === "TRUE" || u === "1" || u === "VERDADEIRO") return { ok: true, value: true };
    if (u === "FALSE" || u === "0" || u === "FALSO") return { ok: true, value: false };
    return { ok: false, message: "BOOL aceita TRUE/FALSE ou 1/0" };
  }
  if (type === "STRING") return { ok: true, value: s.slice(0, 254) };
  if (type === "TIME") {
    const tm = /^(?:T|TIME)#(\d+)(ms|s|m|h)$/i.exec(s);
    if (tm) return { ok: true, value: `T#${tm[1]}${tm[2].toLowerCase()}` };
    if (/^\d+$/.test(s)) return { ok: true, value: Number(s) };
    return { ok: false, message: "TIME aceita T#500ms, T#2s ou milissegundos" };
  }
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return { ok: false, message: `${type} exige número` };
  if (type === "REAL") return { ok: true, value: n };
  if (!Number.isInteger(n)) return { ok: false, message: `${type} exige número inteiro` };
  const range = INT_RANGE[type];
  if (range && (n < range[0] || n > range[1])) {
    return { ok: false, message: `${type} aceita de ${range[0]} a ${range[1]}` };
  }
  return { ok: true, value: n };
}

export function validateVariables(project: PlcProject): PlcIssue[] {
  const issues: PlcIssue[] = [];
  const hw = hardwareChannelMap(project.rack);
  const hasIoHardware = hw.size > 0;
  const byName = new Map<string, PlcVariable[]>();
  const byAddr = new Map<string, PlcVariable[]>();
  const memOwners = new Map<number, PlcVariable[]>();

  for (const v of project.variables) {
    const target = { kind: "variable" as const, id: v.id };
    const label = v.name || "(sem nome)";
    if (!v.name.trim()) {
      issues.push({
        level: "error",
        code: "VAR_NAME_EMPTY",
        message: "Variável sem nome.",
        target,
      });
    } else {
      if (!isIecIdentifier(v.name)) {
        issues.push({
          level: "error",
          code: "VAR_NAME_INVALID",
          message: `${label}: nome inválido na IEC 61131-3 (letras, números e "_", sem espaço, sem começar com número nem palavra reservada).`,
          target,
        });
      }
      const key = v.name.toUpperCase();
      byName.set(key, [...(byName.get(key) ?? []), v]);
    }

    if (v.initialValue !== undefined && v.initialValue !== null) {
      const parsed = parseInitialValue(v.type, String(v.initialValue));
      if (!parsed.ok) {
        issues.push({
          level: "error",
          code: "VAR_INIT_INVALID",
          message: `${label}: valor inicial "${String(v.initialValue)}" inválido — ${parsed.message}.`,
          target,
        });
      }
    }

    const addr = v.address?.trim() ?? "";
    if (!addr) continue;
    const p = parseAddress(addr);
    if (!p) {
      issues.push({
        level: "error",
        code: "ADDR_SYNTAX",
        message: `${label}: endereço "${addr}" inválido (ex.: %I0.0, %Q1.3, %IW0, %MW10, %MD4).`,
        target,
      });
      continue;
    }
    const norm = formatAddress(p);
    byAddr.set(norm, [...(byAddr.get(norm) ?? []), v]);
    const sizes = sizesForType(v.type);
    if (!sizes.includes(p.size)) {
      issues.push({
        level: "error",
        code: "ADDR_TYPE_MISMATCH",
        message:
          sizes.length === 0
            ? `${label}: ${v.type} não usa endereço direto.`
            : `${label}: ${v.type} não cabe em ${norm} (esperado endereço ${sizes
                .map((s) => (s === "X" ? "de bit" : `%${p.area}${s}`))
                .join("/")}).`,
        target,
      });
    }
    if (p.area === "M") {
      for (const b of memoryBytes(p)) memOwners.set(b, [...(memOwners.get(b) ?? []), v]);
    } else if (!hw.has(norm)) {
      issues.push({
        level: "warning",
        code: "ADDR_NO_HARDWARE",
        message: hasIoHardware
          ? `${label}: ${norm} não existe no hardware configurado.`
          : `${label}: ${norm} usa E/S, mas nenhum módulo de E/S foi configurado.`,
        target,
      });
    }
    if (v.usage) {
      const expected = v.usage === "input" ? "I" : v.usage === "output" ? "Q" : "M";
      if (expected !== p.area) {
        issues.push({
          level: "warning",
          code: "ADDR_USAGE_MISMATCH",
          message: `${label}: marcada como ${usageLabel(v.usage)}, mas o endereço ${norm} é de ${areaLabel(p.area)}.`,
          target,
        });
      }
    }
  }

  for (const [, list] of byName) {
    if (list.length < 2) continue;
    for (const v of list) {
      issues.push({
        level: "error",
        code: "VAR_NAME_DUPLICATE",
        message: `${v.name}: nome repetido (${list.length} variáveis; a IEC não diferencia maiúsculas).`,
        target: { kind: "variable", id: v.id },
      });
    }
  }
  for (const [addr, list] of byAddr) {
    if (list.length < 2) continue;
    for (const v of list) {
      issues.push({
        level: "error",
        code: "ADDR_DUPLICATE",
        message: `${v.name || "(sem nome)"}: endereço ${addr} usado por ${list
          .map((x) => x.name || "(sem nome)")
          .join(", ")}.`,
        target: { kind: "variable", id: v.id },
      });
    }
  }
  // Sobreposição de memória entre tamanhos diferentes (%MW0 × %M1.0).
  const overlapReported = new Set<string>();
  for (const [byte, owners] of memOwners) {
    const distinct = [...new Map(owners.map((o) => [o.id, o])).values()];
    if (distinct.length < 2) continue;
    const addrs = new Set(distinct.map((o) => normalizeOrRaw(o.address)));
    if (addrs.size < 2) continue; // mesmo endereço: já acusado como duplicado
    for (const v of distinct) {
      if (overlapReported.has(v.id)) continue;
      overlapReported.add(v.id);
      issues.push({
        level: "warning",
        code: "ADDR_MEMORY_OVERLAP",
        message: `${v.name || "(sem nome)"}: ${normalizeOrRaw(v.address)} sobrepõe o byte %MB${byte} de ${distinct
          .filter((o) => o.id !== v.id)
          .map((o) => o.name || "(sem nome)")
          .join(", ")}.`,
        target: { kind: "variable", id: v.id },
      });
    }
  }
  return issues;
}

function normalizeOrRaw(addr: string): string {
  const p = parseAddress(addr);
  return p ? formatAddress(p) : addr;
}

export function usageLabel(u: NonNullable<PlcVariable["usage"]>): string {
  return u === "input" ? "entrada" : u === "output" ? "saída" : "memória";
}

function areaLabel(a: "I" | "Q" | "M"): string {
  return a === "I" ? "entrada" : a === "Q" ? "saída" : "memória";
}

/** Próximo número livre para o tipo de bloco (OB1, FC1, FB1, DB1…). */
export function nextBlockNumber(blocks: PlcProgramBlock[], type: PlcProgramBlock["type"]): number {
  const used = new Set(blocks.filter((b) => b.type === type).map((b) => b.number));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

export function validateBlocks(project: PlcProject): PlcIssue[] {
  const issues: PlcIssue[] = [];
  const blocks = project.programBlocks;
  if (blocks.length === 0) {
    issues.push({
      level: "error",
      code: "BLOCK_NONE",
      message: "Nenhum bloco de programa. Crie o OB1 (ciclo principal).",
      target: { kind: "rack" },
    });
    return issues;
  }
  if (!blocks.some((b) => b.type === "OB")) {
    issues.push({
      level: "warning",
      code: "BLOCK_NO_OB",
      message: "Sem bloco de organização (OB): nada é chamado no ciclo.",
      target: { kind: "rack" },
    });
  }
  const seenNum = new Map<string, PlcProgramBlock[]>();
  const seenName = new Map<string, PlcProgramBlock[]>();
  for (const b of blocks) {
    const k = `${b.type}${b.number}`;
    seenNum.set(k, [...(seenNum.get(k) ?? []), b]);
    const nk = b.name.toUpperCase();
    seenName.set(nk, [...(seenName.get(nk) ?? []), b]);
    if (!isIecIdentifier(b.name)) {
      issues.push({
        level: "error",
        code: "BLOCK_NAME_INVALID",
        message: `${k} "${b.name}": nome inválido na IEC 61131-3.`,
        target: { kind: "block", id: b.id },
      });
    }
  }
  for (const [k, list] of seenNum) {
    if (list.length > 1) {
      for (const b of list) {
        issues.push({
          level: "error",
          code: "BLOCK_NUMBER_DUPLICATE",
          message: `${k} usado por ${list.length} blocos.`,
          target: { kind: "block", id: b.id },
        });
      }
    }
  }
  for (const [, list] of seenName) {
    if (list.length > 1) {
      for (const b of list) {
        issues.push({
          level: "error",
          code: "BLOCK_NAME_DUPLICATE",
          message: `Nome de bloco "${b.name}" repetido.`,
          target: { kind: "block", id: b.id },
        });
      }
    }
  }
  return issues;
}

/** Todos os achados do projeto (rack + variáveis + blocos). */
export function validatePlcProject(project: PlcProject): PlcIssue[] {
  const rack: PlcIssue[] = validateRack(project.rack).map((r) => ({
    level: r.level,
    code: "RACK",
    message: r.message,
    target: { kind: "rack" },
  }));
  return [...rack, ...validateVariables(project), ...validateBlocks(project)];
}

/** Canais livres por tipo (para o painel). */
export function freeChannels(project: PlcProject): Record<"di" | "do" | "ai" | "ao", number> {
  const used = new Set<string>();
  for (const v of project.variables) {
    const p = v.address ? parseAddress(v.address) : null;
    if (p) used.add(formatAddress(p));
  }
  const out = { di: 0, do: 0, ai: 0, ao: 0 };
  for (const mod of computeRackIo(project.rack)) {
    for (const ch of mod.channels) if (!used.has(ch.address)) out[ch.kind]++;
  }
  return out;
}
