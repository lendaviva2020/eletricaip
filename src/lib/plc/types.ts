export type PlcVendor = "siemens" | "rockwell" | "schneider" | "generic";

export type PlcAddressType = "I" | "Q" | "M" | "DB";

export interface PlcVariable {
  id: string;
  name: string;
  address: string;
  type: "BOOL" | "BYTE" | "WORD" | "DWORD" | "INT" | "DINT" | "REAL" | "TIME" | "STRING";
  initialValue?: number | boolean | string;
  comment: string;
  retentive: boolean;
  /**
   * Uso do sinal, para o endereçamento automático: entrada de campo, saída de
   * campo ou memória interna. Ausente = não definido (o sistema não adivinha).
   */
  usage?: VariableUsage;
}

export type VariableUsage = "input" | "output" | "memory";

export type ModuleCategory = "cpu" | "di" | "do" | "ai" | "ao" | "comm" | "power";

export interface PlcModule {
  id: string;
  catalogKey: string;
  category: ModuleCategory;
  label: string;
  description: string;
  slot: number;
  channels: number;
  params: Record<string, string | number>;
}

export interface PlcRack {
  id: string;
  label: string;
  modules: PlcModule[];
}

export type ProgramLang = "ladder" | "fbd" | "st";

export interface PlcLadderSnapshot {
  rungs: unknown[]; // LadderRung[] — kept opaque here to avoid cycle with editor types
}
export interface PlcFbdSnapshot {
  nodes: unknown[];
  edges: unknown[];
}

export interface PlcProgramBlock {
  id: string;
  name: string;
  type: "OB" | "FC" | "FB" | "DB";
  number: number;
  language: ProgramLang;
  /** Compiled / authored ST source. Updated when user clicks "Compilar" on a ladder/FBD block. */
  code: string;
  comment: string;
  /** Persisted Ladder snapshot for this block (when language === "ladder"). */
  ladder?: PlcLadderSnapshot;
  /** Persisted FBD snapshot for this block (when language === "fbd"). */
  fbd?: PlcFbdSnapshot;
}

export interface PlcProject {
  vendor: PlcVendor;
  rack: PlcRack;
  variables: PlcVariable[];
  programBlocks: PlcProgramBlock[];
  cycleTimeMs: number;
  /**
   * Mapa de E/S do ElétricAi Runtime (tag → endereço real de campo). Validado
   * por `IoMapSchema` ao usar; inválido nunca vira escrita em campo.
   */
  ioMap?: unknown;
}

export interface HardwareModuleDef {
  key: string;
  category: ModuleCategory;
  label: string;
  description: string;
  channels: number;
  /** E/S integradas (só CPUs compactas). */
  onboard?: OnboardIo;
}

/** E/S integradas na própria CPU (CPUs compactas). */
export interface OnboardIo {
  di: number;
  do: number;
  ai: number;
  ao: number;
}

/**
 * Catálogo GENÉRICO de módulos (sem modelo de fabricante — regra do produto).
 * O número de canais é o que define o endereçamento; o fabricante real é
 * escolhido pelo engenheiro na hora de comprar/especificar.
 */
export const HARDWARE_CATALOG: HardwareModuleDef[] = [
  {
    key: "cpu-compact-s",
    category: "cpu",
    label: "CPU compacta P",
    description: "E/S integradas: 6 DI · 4 DO · 2 AI",
    channels: 0,
    onboard: { di: 6, do: 4, ai: 2, ao: 0 },
  },
  {
    key: "cpu-compact-m",
    category: "cpu",
    label: "CPU compacta M",
    description: "E/S integradas: 14 DI · 10 DO · 2 AI",
    channels: 0,
    onboard: { di: 14, do: 10, ai: 2, ao: 0 },
  },
  {
    key: "cpu-modular",
    category: "cpu",
    label: "CPU modular",
    description: "Sem E/S integradas (só módulos)",
    channels: 0,
  },
  {
    key: "cpu-modular-hp",
    category: "cpu",
    label: "CPU modular alto desempenho",
    description: "Sem E/S integradas (só módulos)",
    channels: 0,
  },
  {
    key: "di-8x24v",
    category: "di",
    label: "DI 8×24 Vcc",
    description: "Entrada digital 8 canais",
    channels: 8,
  },
  {
    key: "di-16x24v",
    category: "di",
    label: "DI 16×24 Vcc",
    description: "Entrada digital 16 canais",
    channels: 16,
  },
  {
    key: "di-32x24v",
    category: "di",
    label: "DI 32×24 Vcc",
    description: "Entrada digital 32 canais",
    channels: 32,
  },
  {
    key: "do-8xrelay",
    category: "do",
    label: "DO 8×relé",
    description: "Saída a relé 8 canais",
    channels: 8,
  },
  {
    key: "do-16x24v",
    category: "do",
    label: "DO 16×24 Vcc",
    description: "Saída digital 16 canais",
    channels: 16,
  },
  {
    key: "do-32x24v",
    category: "do",
    label: "DO 32×24 Vcc",
    description: "Saída digital 32 canais",
    channels: 32,
  },
  {
    key: "ai-4x12b",
    category: "ai",
    label: "AI 4×12 bits",
    description: "Entrada analógica 4 canais",
    channels: 4,
  },
  {
    key: "ai-8x12b",
    category: "ai",
    label: "AI 8×12 bits",
    description: "Entrada analógica 8 canais",
    channels: 8,
  },
  {
    key: "ao-4x12b",
    category: "ao",
    label: "AO 4×12 bits",
    description: "Saída analógica 4 canais",
    channels: 4,
  },
  {
    key: "cm-profinet",
    category: "comm",
    label: "Comunicação Profinet",
    description: "Interface de rede Profinet",
    channels: 0,
  },
  {
    key: "cm-modbus",
    category: "comm",
    label: "Comunicação Modbus TCP",
    description: "Interface Modbus TCP",
    channels: 0,
  },
  {
    key: "ps-24v-10a",
    category: "power",
    label: "Fonte 24 Vcc 10 A",
    description: "Fonte de alimentação 24 Vcc 10 A",
    channels: 0,
  },
];

/**
 * Chaves de catálogo antigas (com modelo de fabricante) gravadas em projetos
 * salvos → chave genérica equivalente. Usado só na leitura (`normalizePlcProject`).
 */
export const LEGACY_CATALOG_KEYS: Readonly<Record<string, string>> = {
  "cpu-s7-1211c": "cpu-compact-s",
  "cpu-s7-1214c": "cpu-compact-m",
  "cpu-s7-1511": "cpu-modular",
  "cpu-s7-1516": "cpu-modular-hp",
};

/** Rótulos antigos do catálogo (exibiam modelo de fabricante). */
const LEGACY_LABELS = new Set([
  "CPU S7-1211C",
  "CPU S7-1214C",
  "CPU S7-1511",
  "CPU S7-1516",
  "DI 8×24V",
  "DI 16×24V",
  "DI 32×24V",
  "DO 8×Relé",
  "DO 16×24V",
  "DO 32×24V",
  "AI 4×12bit",
  "AI 8×12bit",
  "AO 4×12bit",
  "CM Profinet",
  "CM Modbus TCP",
  "PS 24V/10A",
]);

export function catalogDef(key: string): HardwareModuleDef | undefined {
  const k = LEGACY_CATALOG_KEYS[key] ?? key;
  return HARDWARE_CATALOG.find((d) => d.key === k);
}

/**
 * Normaliza um projeto lido: troca chaves/rótulos antigos de fabricante pelos
 * genéricos e renumera os slots pela ordem do rack. Não inventa nada: módulos
 * desconhecidos ficam como estão.
 */
export function normalizePlcProject(project: PlcProject): PlcProject {
  let changed = false;
  const modules = project.rack.modules.map((m, i) => {
    const newKey = LEGACY_CATALOG_KEYS[m.catalogKey];
    const def = catalogDef(m.catalogKey);
    const legacyLabel = LEGACY_LABELS.has(m.label);
    const slot = i + 1;
    if (!newKey && !legacyLabel && m.slot === slot) return m;
    changed = true;
    return {
      ...m,
      catalogKey: newKey ?? m.catalogKey,
      label: legacyLabel && def ? def.label : m.label,
      slot,
    };
  });
  if (!changed) return project;
  return { ...project, rack: { ...project.rack, modules } };
}

export const ADDRESS_TYPES: PlcVariable["type"][] = [
  "BOOL",
  "BYTE",
  "WORD",
  "DWORD",
  "INT",
  "DINT",
  "REAL",
  "TIME",
  "STRING",
];

/**
 * Projeto de CLP novo: vazio. Fabricante "genérico" até o usuário escolher e
 * nenhuma variável ou lógica de exemplo — antes nascia "Siemens" com START/STOP,
 * MOTOR_RUN e um FC de motor que o usuário não criou (e o autosave gravava).
 * Só o OB1 vazio, ponto de entrada do ciclo.
 */
export function createDefaultPlcProject(): PlcProject {
  return {
    vendor: "generic",
    rack: { id: "rack-1", label: "Rack Principal", modules: [] },
    variables: [],
    programBlocks: [
      {
        id: "pb-1",
        name: "Main",
        type: "OB",
        number: 1,
        language: "ladder",
        code: "",
        comment: "Ciclo principal",
      },
    ],
    cycleTimeMs: 10,
  };
}
