/**
 * Endereçamento direto de E/S do CLP (IEC 61131-3 §6.5.5, endereços `%`).
 *
 * Convenções adotadas (declaradas na interface, o fabricante real pode usar
 * outro mapa):
 * - Digitais: endereço de bit `%I<byte>.<bit>` / `%Q<byte>.<bit>`; cada módulo
 *   começa num byte novo. E/S integradas da CPU vêm antes dos módulos.
 * - Analógicas: um canal = uma palavra, `%IW<n>` / `%QW<n>`, em área própria
 *   (índice do canal, sem sobrepor os bits digitais).
 * - Memória: `%M<byte>.<bit>` (BOOL), `%MB`, `%MW`, `%MD`.
 *
 * Puro e determinístico (sem store, sem relógio).
 */
import {
  catalogDef,
  type PlcModule,
  type PlcProject,
  type PlcRack,
  type PlcVariable,
} from "./types";

export type AddressArea = "I" | "Q" | "M";
export type AddressSize = "X" | "B" | "W" | "D";

export interface ParsedAddress {
  area: AddressArea;
  size: AddressSize;
  /** Byte (X/B), palavra (W) ou palavra dupla (D) conforme o tamanho. */
  index: number;
  /** Só para endereços de bit. */
  bit?: number;
}

const ADDRESS_RE = /^%([IQM])([XBWD])?(\d{1,5})(?:\.([0-7]))?$/;

/** Lê um endereço direto. Aceita `%I0.0`, `%IX0.0`, `%QW2`, `%MD10`. */
export function parseAddress(raw: string): ParsedAddress | null {
  const m = ADDRESS_RE.exec(raw.trim().toUpperCase());
  if (!m) return null;
  const area = m[1] as AddressArea;
  const explicit = m[2] as AddressSize | undefined;
  const index = Number(m[3]);
  const bit = m[4] === undefined ? undefined : Number(m[4]);
  const size: AddressSize = explicit ?? "X";
  if (size === "X" && bit === undefined) return null; // `%I0` sem bit
  if (size !== "X" && bit !== undefined) return null; // `%IW0.1`
  return { area, size, index, bit };
}

/** Forma canônica para comparação: `%IX0.0` → `%I0.0`. */
export function formatAddress(a: ParsedAddress): string {
  if (a.size === "X") return `%${a.area}${a.index}.${a.bit ?? 0}`;
  return `%${a.area}${a.size}${a.index}`;
}

export function normalizeAddress(raw: string): string | null {
  const p = parseAddress(raw);
  return p ? formatAddress(p) : null;
}

/** Tamanho de endereço compatível com cada tipo IEC. */
export function sizesForType(type: PlcVariable["type"]): AddressSize[] {
  switch (type) {
    case "BOOL":
      return ["X"];
    case "BYTE":
      return ["B"];
    case "WORD":
    case "INT":
      return ["W"];
    case "DWORD":
    case "DINT":
    case "REAL":
    case "TIME":
      return ["D"];
    case "STRING":
      return [];
  }
}

export type IoKind = "di" | "do" | "ai" | "ao";

export interface IoChannel {
  kind: IoKind;
  address: string;
  /** Canal dentro do módulo (0-based). */
  channel: number;
  /** "integrada" quando vem da própria CPU. */
  onboard: boolean;
}

export interface ModuleIo {
  moduleId: string;
  slot: number;
  channels: IoChannel[];
  /** Ex.: "%I0.0 – %I0.7". Vazio quando o módulo não tem E/S. */
  ranges: string[];
}

function moduleChannelCounts(m: PlcModule): Record<IoKind, { n: number; onboard: boolean }[]> {
  const out: Record<IoKind, { n: number; onboard: boolean }[]> = { di: [], do: [], ai: [], ao: [] };
  if (m.category === "cpu") {
    const ob = catalogDef(m.catalogKey)?.onboard;
    if (ob) {
      if (ob.di) out.di.push({ n: ob.di, onboard: true });
      if (ob.do) out.do.push({ n: ob.do, onboard: true });
      if (ob.ai) out.ai.push({ n: ob.ai, onboard: true });
      if (ob.ao) out.ao.push({ n: ob.ao, onboard: true });
    }
  } else if (
    m.category === "di" ||
    m.category === "do" ||
    m.category === "ai" ||
    m.category === "ao"
  ) {
    if (m.channels > 0) out[m.category].push({ n: m.channels, onboard: false });
  }
  return out;
}

/** Endereços de cada módulo do rack, na ordem do rack. */
export function computeRackIo(rack: PlcRack): ModuleIo[] {
  let diByte = 0;
  let doByte = 0;
  let aiWord = 0;
  let aoWord = 0;
  const result: ModuleIo[] = [];
  rack.modules.forEach((m, idx) => {
    const counts = moduleChannelCounts(m);
    const channels: IoChannel[] = [];
    const ranges: string[] = [];
    for (const kind of ["di", "do", "ai", "ao"] as const) {
      for (const group of counts[kind]) {
        const addrs: string[] = [];
        for (let c = 0; c < group.n; c++) {
          let address: string;
          if (kind === "di" || kind === "do") {
            const base = kind === "di" ? diByte : doByte;
            address = `%${kind === "di" ? "I" : "Q"}${base + Math.floor(c / 8)}.${c % 8}`;
          } else {
            const base = kind === "ai" ? aiWord : aoWord;
            address = `%${kind === "ai" ? "I" : "Q"}W${base + c}`;
          }
          addrs.push(address);
          channels.push({ kind, address, channel: c, onboard: group.onboard });
        }
        const bytes = Math.ceil(group.n / 8);
        if (kind === "di") diByte += bytes;
        else if (kind === "do") doByte += bytes;
        else if (kind === "ai") aiWord += group.n;
        else aoWord += group.n;
        if (addrs.length > 0) {
          ranges.push(addrs.length === 1 ? addrs[0] : `${addrs[0]} – ${addrs[addrs.length - 1]}`);
        }
      }
    }
    result.push({ moduleId: m.id, slot: idx + 1, channels, ranges });
  });
  return result;
}

export interface HardwareTotals {
  di: number;
  do: number;
  ai: number;
  ao: number;
}

export function hardwareTotals(rack: PlcRack): HardwareTotals {
  const t: HardwareTotals = { di: 0, do: 0, ai: 0, ao: 0 };
  for (const mod of computeRackIo(rack)) for (const ch of mod.channels) t[ch.kind]++;
  return t;
}

/** Endereço → canal de hardware (normalizado). */
export function hardwareChannelMap(rack: PlcRack): Map<string, IoChannel & { moduleId: string }> {
  const map = new Map<string, IoChannel & { moduleId: string }>();
  for (const mod of computeRackIo(rack)) {
    for (const ch of mod.channels) map.set(ch.address, { ...ch, moduleId: mod.moduleId });
  }
  return map;
}

/** Uso efetivo: o declarado ou, com endereço válido, o da área do endereço. */
export function effectiveUsage(v: PlcVariable): PlcVariable["usage"] {
  if (v.usage) return v.usage;
  const p = v.address ? parseAddress(v.address) : null;
  if (!p) return undefined;
  return p.area === "I" ? "input" : p.area === "Q" ? "output" : "memory";
}

export interface AutoAddressResult {
  /** id da variável → endereço atribuído. */
  assigned: Record<string, string>;
  /** Variáveis sem endereço que ficaram pendentes, com o motivo. */
  pending: { id: string; name: string; reason: string }[];
}

/**
 * Endereçamento automático: só preenche variáveis SEM endereço. Entradas e
 * saídas vão para o próximo canal LIVRE do hardware configurado; memória para
 * a próxima posição livre de `%M`. Sem uso definido, sem canal livre ou tipo
 * incompatível com o canal → fica pendente (nunca vai para outra área).
 */
export function autoAssignAddresses(project: PlcProject): AutoAddressResult {
  const used = new Set<string>();
  const usedMemBytes = new Set<number>();
  const markMem = (p: ParsedAddress) => {
    const span = p.size === "X" || p.size === "B" ? 1 : p.size === "W" ? 2 : 4;
    const start = p.size === "W" ? p.index * 2 : p.size === "D" ? p.index * 4 : p.index;
    for (let b = start; b < start + span; b++) usedMemBytes.add(b);
  };
  for (const v of project.variables) {
    const p = v.address ? parseAddress(v.address) : null;
    if (!p) continue;
    used.add(formatAddress(p));
    if (p.area === "M") markMem(p);
  }
  const hw = computeRackIo(project.rack).flatMap((m) => m.channels);
  const free = (kind: IoKind) => hw.filter((c) => c.kind === kind && !used.has(c.address));
  const queues: Record<IoKind, IoChannel[]> = {
    di: free("di"),
    do: free("do"),
    ai: free("ai"),
    ao: free("ao"),
  };

  // Bits de memória: compartilham bytes entre si, mas não com %MW/%MD.
  let memBitCursor = 0;
  const nextMemBit = (): string => {
    for (;;) {
      const byte = Math.floor(memBitCursor / 8);
      const bit = memBitCursor % 8;
      memBitCursor++;
      const addr = `%M${byte}.${bit}`;
      if (used.has(addr)) continue;
      const fullByteTaken = [...used].some((u) => {
        const p = parseAddress(u);
        return p !== null && p.area === "M" && p.size !== "X" && usedByteOf(p).includes(byte);
      });
      if (fullByteTaken) continue;
      used.add(addr);
      return addr;
    }
  };
  const nextMemWide = (size: "B" | "W" | "D"): string => {
    const span = size === "B" ? 1 : size === "W" ? 2 : 4;
    // Depois da área de bits já usada, alinhado ao tamanho.
    const bitBytes = new Set<number>();
    for (const u of used) {
      const p = parseAddress(u);
      if (p && p.area === "M" && p.size === "X") bitBytes.add(p.index);
    }
    for (let idx = 0; ; idx++) {
      const start = idx * span;
      let ok = true;
      for (let b = start; b < start + span; b++) {
        if (usedMemBytes.has(b) || bitBytes.has(b)) ok = false;
      }
      if (!ok) continue;
      for (let b = start; b < start + span; b++) usedMemBytes.add(b);
      const addr = `%M${size}${idx}`;
      used.add(addr);
      return addr;
    }
  };

  const assigned: Record<string, string> = {};
  const pending: AutoAddressResult["pending"] = [];
  const sorted = [...project.variables].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  for (const v of sorted) {
    if (v.address && v.address.trim() !== "") continue;
    const label = v.name || "(sem nome)";
    if (!v.usage) {
      pending.push({
        id: v.id,
        name: label,
        reason: "uso não definido (entrada, saída ou memória)",
      });
      continue;
    }
    if (v.type === "STRING") {
      pending.push({ id: v.id, name: label, reason: "STRING não tem endereço direto" });
      continue;
    }
    if (v.usage === "memory") {
      const sizes = sizesForType(v.type);
      assigned[v.id] = sizes[0] === "X" ? nextMemBit() : nextMemWide(sizes[0] as "B" | "W" | "D");
      continue;
    }
    const digital = v.type === "BOOL";
    const analog = v.type === "INT" || v.type === "WORD";
    if (!digital && !analog) {
      pending.push({
        id: v.id,
        name: label,
        reason: `${v.type} não corresponde a canal de E/S (use BOOL ou INT/WORD)`,
      });
      continue;
    }
    const kind: IoKind = v.usage === "input" ? (digital ? "di" : "ai") : digital ? "do" : "ao";
    const ch = queues[kind].shift();
    if (!ch) {
      pending.push({
        id: v.id,
        name: label,
        reason: `sem canal ${kind.toUpperCase()} livre no hardware configurado`,
      });
      continue;
    }
    used.add(ch.address);
    assigned[v.id] = ch.address;
  }
  return { assigned, pending };
}

function usedByteOf(p: ParsedAddress): number[] {
  if (p.size === "X" || p.size === "B") return [p.index];
  if (p.size === "W") return [p.index * 2, p.index * 2 + 1];
  return [p.index * 4, p.index * 4 + 1, p.index * 4 + 2, p.index * 4 + 3];
}

/** Bytes de memória ocupados por um endereço `%M` (para detectar sobreposição). */
export function memoryBytes(p: ParsedAddress): number[] {
  return p.area === "M" ? usedByteOf(p) : [];
}
