// ============================================================================
// Edição do projeto do Studio IEC (puro e testável): criar/excluir POUs, tags
// globais e o grafo SFC. Tudo nasce vazio; nenhum dado é inventado.
// ============================================================================

import type {
  ElementaryDataType,
  IndustrialProject,
  POU,
  POUType,
  SFCAction,
  SFCStep,
  SFCTransition,
  Tag,
} from "./canonical/types";
import { generateUuid as uuidv4 } from "./canonical/uuid";

export type EditResult =
  { ok: true; project: IndustrialProject; id: string } | { ok: false; error: string };

const RESERVED = new Set([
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
  "VAR_GLOBAL",
  "VAR_TEMP",
  "VAR_EXTERNAL",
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
  "EXIT",
  "RETURN",
  "AND",
  "OR",
  "XOR",
  "NOT",
  "MOD",
  "TRUE",
  "FALSE",
  "TON",
  "TOF",
  "TP",
  "CTU",
  "CTD",
  "R_TRIG",
  "F_TRIG",
  "SR",
  "RS",
  "BOOL",
  "INT",
  "DINT",
  "REAL",
  "LREAL",
  "TIME",
  "STRING",
  "WORD",
  "BYTE",
  "DWORD",
]);

/** Valida identificador IEC 61131-3 (letra/_ inicial, sem `__`, não reservado). */
export function validateIecIdentifier(name: string): string | null {
  const n = name.trim();
  if (!n) return "Informe um nome.";
  if (n.length > 64) return "Nome muito longo (máximo 64 caracteres).";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n))
    return "Use só letras sem acento, números e _ (começando por letra ou _).";
  if (n.includes("__")) return "Não use dois _ seguidos.";
  if (RESERVED.has(n.toUpperCase())) return `'${n}' é palavra reservada IEC.`;
  return null;
}

function nameTaken(project: IndustrialProject, name: string, exceptId?: string): boolean {
  const lower = name.toLowerCase();
  return (
    project.pous.some((p) => p.id !== exceptId && p.name.toLowerCase() === lower) ||
    project.tags.some((t) => t.id !== exceptId && t.name.toLowerCase() === lower)
  );
}

/** Esqueleto mínimo e válido da POU, sem variáveis ou lógica inventadas. */
export function pouSkeleton(name: string, pouType: POUType, returnType = "BOOL"): string {
  if (pouType === "FUNCTION") {
    return `FUNCTION ${name} : ${returnType}\nVAR_INPUT\nEND_VAR\nVAR\nEND_VAR\n\n${name} := ${returnType === "BOOL" ? "FALSE" : "0"};\n\nEND_FUNCTION\n`;
  }
  if (pouType === "FUNCTION_BLOCK") {
    return `FUNCTION_BLOCK ${name}\nVAR_INPUT\nEND_VAR\nVAR_OUTPUT\nEND_VAR\nVAR\nEND_VAR\n\n(* Escreva a lógica aqui *)\n\nEND_FUNCTION_BLOCK\n`;
  }
  return `PROGRAM ${name}\nVAR\nEND_VAR\n\n(* Escreva a lógica aqui *)\n\nEND_PROGRAM\n`;
}

export interface NewPouInput {
  name: string;
  pouType: POUType;
  language: "ST" | "SFC";
  returnType?: string;
}

export function createPou(project: IndustrialProject, input: NewPouInput): EditResult {
  const name = input.name.trim();
  const err = validateIecIdentifier(name);
  if (err) return { ok: false, error: err };
  if (nameTaken(project, name)) return { ok: false, error: `Já existe '${name}' no projeto.` };
  if (input.language === "SFC" && input.pouType !== "PROGRAM")
    return { ok: false, error: "SFC só pode ser usado em PROGRAM." };

  const id = uuidv4();
  const pou: POU = {
    id,
    tenantId: project.tenantId,
    projectId: project.id,
    name,
    pouType: input.pouType,
    language: input.language,
    returnType: input.pouType === "FUNCTION" ? (input.returnType ?? "BOOL") : undefined,
    variables: [],
    rawSourceST: input.language === "ST" ? pouSkeleton(name, input.pouType, input.returnType) : "",
    networks:
      input.language === "SFC"
        ? [
            {
              id: uuidv4(),
              number: 1,
              comment: "",
              language: "SFC",
              stSource: "",
              rungs: [],
              fbdNodes: [],
              fbdConnections: [],
              sfcSteps: [],
              sfcTransitions: [],
            },
          ]
        : [],
    actions: [],
    methods: [],
    properties: [],
    implementedInterfaces: [],
    comment: "",
  };
  // PROGRAM entra na tarefa principal (senão nunca executa na simulação).
  const tasks =
    input.pouType === "PROGRAM" && project.taskConfigurations.length > 0
      ? project.taskConfigurations.map((t, i) =>
          i === 0 ? { ...t, pouIds: [...t.pouIds, id] } : t,
        )
      : project.taskConfigurations;
  return {
    ok: true,
    id,
    project: {
      ...project,
      pous: [...project.pous, pou],
      taskConfigurations: tasks,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function deletePou(project: IndustrialProject, pouId: string): IndustrialProject {
  return {
    ...project,
    pous: project.pous.filter((p) => p.id !== pouId),
    taskConfigurations: project.taskConfigurations.map((t) => ({
      ...t,
      pouIds: t.pouIds.filter((id) => id !== pouId),
    })),
    updatedAt: new Date().toISOString(),
  };
}

/** Renomeia a POU e o cabeçalho do código ST (`PROGRAM Antigo` → `PROGRAM Novo`). */
export function renamePou(project: IndustrialProject, pouId: string, newName: string): EditResult {
  const name = newName.trim();
  const err = validateIecIdentifier(name);
  if (err) return { ok: false, error: err };
  if (nameTaken(project, name, pouId))
    return { ok: false, error: `Já existe '${name}' no projeto.` };
  const pou = project.pous.find((p) => p.id === pouId);
  if (!pou) return { ok: false, error: "POU não encontrada." };
  const header = new RegExp(`^(\\s*(?:PROGRAM|FUNCTION_BLOCK|FUNCTION)\\s+)${pou.name}\\b`, "im");
  const updated: POU = { ...pou, name, rawSourceST: pou.rawSourceST.replace(header, `$1${name}`) };
  return {
    ok: true,
    id: pouId,
    project: {
      ...project,
      pous: project.pous.map((p) => (p.id === pouId ? updated : p)),
      updatedAt: new Date().toISOString(),
    },
  };
}

export function updatePouSource(
  project: IndustrialProject,
  pouId: string,
  source: string,
): IndustrialProject {
  return {
    ...project,
    pous: project.pous.map((p) => (p.id === pouId ? { ...p, rawSourceST: source } : p)),
    updatedAt: new Date().toISOString(),
  };
}

export const TAG_DATA_TYPES: ElementaryDataType[] = [
  "BOOL",
  "INT",
  "DINT",
  "REAL",
  "TIME",
  "WORD",
  "STRING",
];

export interface NewTagInput {
  name: string;
  dataType: ElementaryDataType;
  description?: string;
  engineeringUnit?: string;
  /** Texto digitado; vazio = valor padrão IEC do tipo. */
  initialValue?: string;
}

/** Converte o valor inicial digitado para o tipo; `undefined` = inválido. */
export function parseTagValue(
  dataType: ElementaryDataType,
  raw: string | undefined,
): boolean | number | string | undefined {
  const v = (raw ?? "").trim();
  if (dataType === "BOOL") {
    if (v === "") return false;
    const u = v.toUpperCase();
    if (u === "TRUE" || u === "1") return true;
    if (u === "FALSE" || u === "0") return false;
    return undefined;
  }
  if (dataType === "STRING" || dataType === "WSTRING") return v;
  if (v === "") return 0;
  const n = Number(v.replace(",", "."));
  if (!Number.isFinite(n)) return undefined;
  if (
    [
      "INT",
      "DINT",
      "SINT",
      "LINT",
      "UINT",
      "UDINT",
      "USINT",
      "ULINT",
      "WORD",
      "BYTE",
      "DWORD",
      "LWORD",
    ].includes(dataType) &&
    !Number.isInteger(n)
  )
    return undefined;
  return n;
}

export function createTag(project: IndustrialProject, input: NewTagInput): EditResult {
  const name = input.name.trim();
  const err = validateIecIdentifier(name);
  if (err) return { ok: false, error: err };
  if (nameTaken(project, name)) return { ok: false, error: `Já existe '${name}' no projeto.` };
  const initial = parseTagValue(input.dataType, input.initialValue);
  if (initial === undefined)
    return { ok: false, error: `Valor inicial inválido para ${input.dataType}.` };
  const id = uuidv4();
  const tag: Tag = {
    id,
    tenantId: project.tenantId,
    projectId: project.id,
    name,
    code: name,
    dataType: input.dataType,
    engineeringUnit: (input.engineeringUnit ?? "").trim(),
    description: (input.description ?? "").trim(),
    initialValue: initial,
    currentValue: initial,
    quality: "SIMULATED",
    provenance: "SIMULATED",
    isForced: false,
    historyEnabled: false,
    sampleIntervalMs: 1000,
  };
  return {
    ok: true,
    id,
    project: { ...project, tags: [...project.tags, tag], updatedAt: new Date().toISOString() },
  };
}

export function deleteTag(project: IndustrialProject, tagId: string): IndustrialProject {
  return {
    ...project,
    tags: project.tags.filter((t) => t.id !== tagId),
    controllers: project.controllers.map((c) => ({
      ...c,
      rackModules: c.rackModules.map((m) => ({
        ...m,
        channels: m.channels.map((ch) =>
          ch.mappedTagId === tagId ? { ...ch, mappedTagId: undefined } : ch,
        ),
      })),
    })),
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// SFC: sequência linear de passos. Cada passo (menos o último) tem transição
// para o seguinte; o usuário pode fechar o ciclo (último → inicial).
// ---------------------------------------------------------------------------

function mapSfc(
  project: IndustrialProject,
  pouId: string,
  fn: (
    steps: SFCStep[],
    transitions: SFCTransition[],
  ) => { steps: SFCStep[]; transitions: SFCTransition[] },
): IndustrialProject {
  return {
    ...project,
    pous: project.pous.map((p) => {
      if (p.id !== pouId || p.language !== "SFC" || !p.networks[0]) return p;
      const net = p.networks[0];
      const r = fn(net.sfcSteps, net.sfcTransitions);
      return {
        ...p,
        networks: [
          { ...net, sfcSteps: r.steps, sfcTransitions: r.transitions },
          ...p.networks.slice(1),
        ],
      };
    }),
    updatedAt: new Date().toISOString(),
  };
}

export function addSfcStep(project: IndustrialProject, pouId: string, name: string): EditResult {
  const n = name.trim();
  const err = validateIecIdentifier(n);
  if (err) return { ok: false, error: err };
  const pou = project.pous.find((p) => p.id === pouId);
  const steps = pou?.networks[0]?.sfcSteps ?? [];
  if (!pou || pou.language !== "SFC") return { ok: false, error: "POU SFC não encontrada." };
  if (steps.some((s) => s.name.toLowerCase() === n.toLowerCase()))
    return { ok: false, error: `Já existe o passo '${n}'.` };
  const id = uuidv4();
  const updated = mapSfc(project, pouId, (st, tr) => {
    const step: SFCStep = {
      id,
      stepNumber: st.length,
      name: n,
      isInitial: st.length === 0,
      isActive: false,
      timeInStepMs: 0,
      actions: [],
      x: 0,
      y: 0,
    };
    const prev = st[st.length - 1];
    const initial = st.find((s) => s.isInitial) ?? st[0];
    if (!prev) return { steps: [step], transitions: tr };
    // Volta ao inicial (se existir) passa a sair do novo último passo.
    const loop = tr.find(
      (t) =>
        initial &&
        prev.id !== initial.id &&
        t.fromStepIds.includes(prev.id) &&
        t.toStepIds.includes(initial.id),
    );
    const base = loop ? tr.filter((t) => t.id !== loop.id) : tr;
    // Transição do passo anterior para o novo: FALSE até o usuário definir a condição.
    const transitions: SFCTransition[] = [
      ...base,
      {
        id: uuidv4(),
        fromStepIds: [prev.id],
        toStepIds: [id],
        conditionST: "FALSE",
        isSatisfied: false,
        x: 0,
        y: 0,
      },
      ...(loop && initial ? [{ ...loop, fromStepIds: [id] }] : []),
    ];
    return { steps: [...st, step], transitions };
  });
  return { ok: true, id, project: updated };
}

export function removeSfcStep(
  project: IndustrialProject,
  pouId: string,
  stepId: string,
): IndustrialProject {
  return mapSfc(project, pouId, (st, tr) => {
    const idx = st.findIndex((s) => s.id === stepId);
    if (idx < 0) return { steps: st, transitions: tr };
    const prev = st[idx - 1];
    const next = st[idx + 1];
    let transitions = tr.filter(
      (t) => !t.fromStepIds.includes(stepId) && !t.toStepIds.includes(stepId),
    );
    if (prev && next) {
      transitions = [
        ...transitions,
        {
          id: uuidv4(),
          fromStepIds: [prev.id],
          toStepIds: [next.id],
          conditionST: "FALSE",
          isSatisfied: false,
          x: 0,
          y: 0,
        },
      ];
    }
    const steps = st.filter((s) => s.id !== stepId).map((s, i) => ({ ...s, stepNumber: i }));
    if (steps.length > 0 && !steps.some((s) => s.isInitial))
      steps[0] = { ...steps[0], isInitial: true };
    return { steps, transitions };
  });
}

export function updateSfcStep(
  project: IndustrialProject,
  pouId: string,
  stepId: string,
  patch: Partial<Pick<SFCStep, "name" | "isInitial">>,
): IndustrialProject {
  return mapSfc(project, pouId, (st, tr) => ({
    steps: st.map((s) => {
      if (s.id === stepId) return { ...s, ...patch };
      // Um único passo inicial na sequência linear.
      if (patch.isInitial) return { ...s, isInitial: false };
      return s;
    }),
    transitions: tr,
  }));
}

export function setTransitionCondition(
  project: IndustrialProject,
  pouId: string,
  transitionId: string,
  condition: string,
): IndustrialProject {
  const c = condition.trim() || "FALSE";
  return mapSfc(project, pouId, (st, tr) => ({
    steps: st,
    transitions: tr.map((t) => (t.id === transitionId ? { ...t, conditionST: c } : t)),
  }));
}

/** Liga (ou desliga) a volta do último passo ao inicial. */
export function setSfcLoop(
  project: IndustrialProject,
  pouId: string,
  enabled: boolean,
): IndustrialProject {
  return mapSfc(project, pouId, (st, tr) => {
    const last = st[st.length - 1];
    const initial = st.find((s) => s.isInitial) ?? st[0];
    if (!last || !initial || last.id === initial.id) return { steps: st, transitions: tr };
    const isLoop = (t: SFCTransition) =>
      t.fromStepIds.includes(last.id) && t.toStepIds.includes(initial.id);
    const without = tr.filter((t) => !isLoop(t));
    return {
      steps: st,
      transitions: enabled
        ? [
            ...without,
            {
              id: uuidv4(),
              fromStepIds: [last.id],
              toStepIds: [initial.id],
              conditionST: "FALSE",
              isSatisfied: false,
              x: 0,
              y: 0,
            },
          ]
        : without,
    };
  });
}

export function addSfcAction(
  project: IndustrialProject,
  pouId: string,
  stepId: string,
  action: { variable: string; qualifier: "N" | "S" | "R" },
): EditResult {
  const v = action.variable.trim();
  const err = validateIecIdentifier(v);
  if (err) return { ok: false, error: err };
  const id = uuidv4();
  const act: SFCAction = { id, actionName: v, qualifier: action.qualifier, stCode: "" };
  return {
    ok: true,
    id,
    project: mapSfc(project, pouId, (st, tr) => ({
      steps: st.map((s) => (s.id === stepId ? { ...s, actions: [...s.actions, act] } : s)),
      transitions: tr,
    })),
  };
}

export function removeSfcAction(
  project: IndustrialProject,
  pouId: string,
  stepId: string,
  actionId: string,
): IndustrialProject {
  return mapSfc(project, pouId, (st, tr) => ({
    steps: st.map((s) =>
      s.id === stepId ? { ...s, actions: s.actions.filter((a) => a.id !== actionId) } : s,
    ),
    transitions: tr,
  }));
}
