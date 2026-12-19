// Operações puras de edição de redes Ladder (sem store, sem React).
// Usadas pelo editor (rung-grid) e testadas isoladamente.
//
// Regras:
// - Nenhum operando é inventado: instrução nova nasce SEM tag (o validador
//   cobra a ligação). Presets de temporizador/contador vêm da biblioteca.
// - Identificadores são sempre únicos (o estado de temporizadores, contadores
//   e bordas é indexado pelo id da instrução).
import { LADDER_ELEMENTS_BY_ID } from "./definitions";
import {
  ensureRungTopology,
  generateUniqueRungId,
  isOutputKind,
  type LadderBranch,
  type LadderBranchItem,
  type LadderCellKind,
  type LadderInstruction,
  type LadderRung,
  type RungTopology,
} from "./types";

let idCounter = 0;

/** Id único e estável dentro da sessão (Date.now() sozinho colide no mesmo ms). */
export function newLadderId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

const TIMER_KINDS = new Set<LadderCellKind>(["TON", "TOF", "TP", "TONR"]);
const COUNTER_KINDS = new Set<LadderCellKind>(["CTU", "CTD", "CTUD"]);

/** Kinds que a biblioteca oferece E o scan-core executa. */
export function isPaletteKind(kind: string): kind is LadderCellKind {
  const el = LADDER_ELEMENTS_BY_ID[kind];
  return Boolean(el && el.supported);
}

/**
 * Instrução nova, sem tag. Parâmetros de entrada/saída dos blocos ficam vazios;
 * só o preset (PT/PV) recebe o valor padrão da biblioteca, que o usuário ajusta.
 */
export function createInstruction(kind: LadderCellKind): LadderInstruction {
  const inst: LadderInstruction = { id: newLadderId("inst"), kind, operand: "" };
  const el = LADDER_ELEMENTS_BY_ID[kind];
  if (TIMER_KINDS.has(kind)) {
    const pt = el?.params.PT?.defaultValue;
    inst.preset = typeof pt === "number" ? pt : 1000;
    inst.params = { PT: inst.preset };
  } else if (COUNTER_KINDS.has(kind)) {
    const pv = el?.params.PV?.defaultValue;
    inst.preset = typeof pv === "number" ? pv : 10;
    inst.params = { PV: inst.preset };
  } else if (el && Object.keys(el.params).length > 0) {
    // Blocos (comparadores, matemáticos, lógicos, MOVE): pinos sem ligação.
    inst.params = Object.fromEntries(Object.keys(el.params).map((k) => [k, ""]));
  }
  return inst;
}

/** Saída "vazia" criada por padrão numa rede nova (OTE sem tag). */
function isPlaceholderOutput(o: LadderInstruction): boolean {
  return o.kind === "OTE" && !o.operand && !o.params?.OUT;
}

/**
 * Insere uma instrução na rede: saídas vão para a coluna de saída (substituindo a
 * bobina vazia padrão), as demais na linha série na posição `index`.
 * Retorna a nova rede (cópia) e a posição seguinte do cursor.
 */
export function insertInstruction(
  rung: LadderRung,
  inst: LadderInstruction,
  index?: number,
): { rung: LadderRung; nextIndex: number } {
  const topology = cloneTopology(ensureRungTopology(structuredCloneRung(rung)));
  const items = topology.rootBranch.items;
  if (isOutputKind(inst.kind)) {
    const ph = topology.outputs.findIndex(isPlaceholderOutput);
    if (ph >= 0) topology.outputs[ph] = inst;
    else topology.outputs.push(inst);
    return { rung: { ...rung, topology }, nextIndex: index ?? items.length };
  }
  const at = Math.max(0, Math.min(index ?? items.length, items.length));
  items.splice(at, 0, { id: newLadderId("item"), type: "instruction", instruction: inst });
  return { rung: { ...rung, topology }, nextIndex: at + 1 };
}

/**
 * Cria um ramo paralelo (OR / selo). Se `elementId` for uma instrução da linha
 * série, ela vira o 1º ramo e um contato NA sem tag vira o 2º (o selo clássico).
 * Sem seleção, cria dois contatos NA sem tag no fim da linha.
 */
export function addParallelBranch(rung: LadderRung, elementId?: string): LadderRung {
  const topology = cloneTopology(ensureRungTopology(structuredCloneRung(rung)));
  const items = topology.rootBranch.items;
  const newContactBranch = (): LadderBranch => ({
    id: newLadderId("br"),
    items: [
      { id: newLadderId("item"), type: "instruction", instruction: createInstruction("XIC") },
    ],
  });
  const idx = elementId
    ? items.findIndex((it) => it.type === "instruction" && it.instruction.id === elementId)
    : -1;
  if (idx >= 0) {
    const existing = items[idx];
    items[idx] = {
      id: newLadderId("par"),
      type: "parallel",
      branches: [{ id: newLadderId("br"), items: [existing] }, newContactBranch()],
    };
  } else {
    items.push({
      id: newLadderId("par"),
      type: "parallel",
      branches: [newContactBranch(), newContactBranch()],
    });
  }
  return { ...rung, topology };
}

/** Acrescenta um ramo ao primeiro bloco paralelo (ou cria um, se não houver). */
export function addBranchLevel(rung: LadderRung, elementId?: string): LadderRung {
  const topology = cloneTopology(ensureRungTopology(structuredCloneRung(rung)));
  const par = topology.rootBranch.items.find((it) => it.type === "parallel");
  if (!par || par.type !== "parallel") return addParallelBranch(rung, elementId);
  par.branches.push({
    id: newLadderId("br"),
    items: [
      { id: newLadderId("item"), type: "instruction", instruction: createInstruction("XIC") },
    ],
  });
  return { ...rung, topology };
}

/** Remove a instrução (série, ramos ou saídas). Ramos vazios e paralelos com 1 ramo são desfeitos. */
export function removeInstruction(rung: LadderRung, elementId: string): LadderRung {
  const topology = cloneTopology(ensureRungTopology(structuredCloneRung(rung)));
  const prune = (items: LadderBranchItem[]): LadderBranchItem[] => {
    const out: LadderBranchItem[] = [];
    for (const it of items) {
      if (it.type === "instruction") {
        if (it.instruction.id !== elementId) out.push(it);
        continue;
      }
      const branches = it.branches
        .map((b) => ({ ...b, items: prune(b.items) }))
        .filter((b) => b.items.length > 0);
      if (branches.length === 0) continue;
      if (branches.length === 1) out.push(...branches[0].items);
      else out.push({ ...it, branches });
    }
    return out;
  };
  topology.rootBranch.items = prune(topology.rootBranch.items);
  topology.outputs = topology.outputs.filter((o) => o.id !== elementId);
  const cells = rung.cells.map((row) =>
    row.map((c) => (c.id === elementId ? { kind: "EMPTY" as const, operand: "" } : c)),
  );
  return { ...rung, cells, topology };
}

/** Atualiza uma instrução pelo id (nunca por nome de tag: duas instruções podem ter a mesma). */
export function updateInstruction(
  rung: LadderRung,
  elementId: string,
  patch: Partial<Omit<LadderInstruction, "id">>,
): LadderRung {
  const topology = cloneTopology(ensureRungTopology(structuredCloneRung(rung)));
  const apply = (i: LadderInstruction): LadderInstruction =>
    i.id === elementId ? { ...i, ...patch, id: i.id } : i;
  const walk = (items: LadderBranchItem[]): LadderBranchItem[] =>
    items.map((it) =>
      it.type === "instruction"
        ? { ...it, instruction: apply(it.instruction) }
        : { ...it, branches: it.branches.map((b) => ({ ...b, items: walk(b.items) })) },
    );
  topology.rootBranch.items = walk(topology.rootBranch.items);
  topology.outputs = topology.outputs.map(apply);
  const cells = rung.cells.map((row) =>
    row.map((c) => (c.id === elementId ? { ...c, ...patch, id: c.id } : c)),
  );
  return { ...rung, cells, topology };
}

/** Procura a instrução pelo id em toda a rede. */
export function findInstruction(rung: LadderRung, elementId: string): LadderInstruction | null {
  const topology = ensureRungTopology(rung);
  const walk = (items: LadderBranchItem[]): LadderInstruction | null => {
    for (const it of items) {
      if (it.type === "instruction") {
        if (it.instruction.id === elementId) return it.instruction;
      } else {
        for (const b of it.branches) {
          const f = walk(b.items);
          if (f) return f;
        }
      }
    }
    return null;
  };
  return (
    walk(topology.rootBranch.items) ?? topology.outputs.find((o) => o.id === elementId) ?? null
  );
}

/** Cópia profunda da topologia com TODOS os ids renovados. */
export function cloneTopology(t: RungTopology, renewIds = false): RungTopology {
  const nid = (old: string, p: string) => (renewIds ? newLadderId(p) : old);
  const cloneInst = (i: LadderInstruction): LadderInstruction => ({
    ...i,
    id: nid(i.id, "inst"),
    params: i.params ? { ...i.params } : undefined,
    energized: renewIds ? false : i.energized,
  });
  const cloneItems = (items: LadderBranchItem[]): LadderBranchItem[] =>
    items.map((it) =>
      it.type === "instruction"
        ? { id: nid(it.id, "item"), type: "instruction", instruction: cloneInst(it.instruction) }
        : {
            id: nid(it.id, "par"),
            type: "parallel",
            branches: it.branches.map((b) => ({ id: nid(b.id, "br"), items: cloneItems(b.items) })),
          },
    );
  return {
    ...t,
    rootBranch: { id: nid(t.rootBranch.id, "root"), items: cloneItems(t.rootBranch.items) },
    outputs: t.outputs.map(cloneInst),
  };
}

function structuredCloneRung(r: LadderRung): LadderRung {
  return { ...r, cells: r.cells.map((row) => row.map((c) => ({ ...c }))) };
}

/**
 * Duplica a rede (duplicar/colar): mantém a lógica COMPLETA da topologia — antes
 * a cópia era refeita a partir da matriz legada e perdia blocos e ramos — com
 * ids novos, sem origem do unifilar (a cópia é do engenheiro).
 */
export function cloneRung(rung: LadderRung): LadderRung {
  const topology = cloneTopology(ensureRungTopology(structuredCloneRung(rung)), true);
  const id = generateUniqueRungId();
  const label = `${rung.comment || rung.label} (cópia)`;
  topology.id = id;
  topology.comment = label;
  return {
    id,
    label,
    comment: label,
    cols: rung.cols,
    cells: rung.cells.map((row) =>
      row.map((c) => ({ ...c, id: c.id ? newLadderId("c") : undefined, energized: false })),
    ),
    topology,
  };
}
