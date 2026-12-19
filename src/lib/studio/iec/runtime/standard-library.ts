// ============================================================================
// Biblioteca padrão IEC 61131-3 conhecida pelo Studio IEC: blocos de função
// (temporizadores, contadores, bordas, biestáveis) e funções. Fonte única para
// a análise semântica, a geração de código, a execução e o autocompletar.
// ============================================================================

export interface StdPin {
  name: string;
  dataType: string;
  description: string;
}

export interface StdFunctionBlock {
  name: string;
  description: string;
  inputs: StdPin[];
  outputs: StdPin[];
}

export const STANDARD_FUNCTION_BLOCKS: Record<string, StdFunctionBlock> = {
  TON: {
    name: "TON",
    description: "Temporizador com retardo na ligação",
    inputs: [
      { name: "IN", dataType: "BOOL", description: "Entrada de partida" },
      { name: "PT", dataType: "TIME", description: "Tempo programado" },
    ],
    outputs: [
      { name: "Q", dataType: "BOOL", description: "Saída após o tempo" },
      { name: "ET", dataType: "TIME", description: "Tempo decorrido" },
    ],
  },
  TOF: {
    name: "TOF",
    description: "Temporizador com retardo no desligamento",
    inputs: [
      { name: "IN", dataType: "BOOL", description: "Entrada" },
      { name: "PT", dataType: "TIME", description: "Tempo programado" },
    ],
    outputs: [
      { name: "Q", dataType: "BOOL", description: "Saída" },
      { name: "ET", dataType: "TIME", description: "Tempo decorrido" },
    ],
  },
  TP: {
    name: "TP",
    description: "Pulso de duração fixa",
    inputs: [
      { name: "IN", dataType: "BOOL", description: "Disparo" },
      { name: "PT", dataType: "TIME", description: "Duração do pulso" },
    ],
    outputs: [
      { name: "Q", dataType: "BOOL", description: "Pulso" },
      { name: "ET", dataType: "TIME", description: "Tempo decorrido" },
    ],
  },
  CTU: {
    name: "CTU",
    description: "Contador crescente",
    inputs: [
      { name: "CU", dataType: "BOOL", description: "Pulso de contagem (borda de subida)" },
      { name: "RESET", dataType: "BOOL", description: "Zera a contagem" },
      { name: "PV", dataType: "INT", description: "Valor programado" },
    ],
    outputs: [
      { name: "Q", dataType: "BOOL", description: "CV >= PV" },
      { name: "CV", dataType: "INT", description: "Valor atual" },
    ],
  },
  CTD: {
    name: "CTD",
    description: "Contador decrescente",
    inputs: [
      { name: "CD", dataType: "BOOL", description: "Pulso de contagem (borda de subida)" },
      { name: "LOAD", dataType: "BOOL", description: "Carrega PV em CV" },
      { name: "PV", dataType: "INT", description: "Valor programado" },
    ],
    outputs: [
      { name: "Q", dataType: "BOOL", description: "CV <= 0" },
      { name: "CV", dataType: "INT", description: "Valor atual" },
    ],
  },
  R_TRIG: {
    name: "R_TRIG",
    description: "Detector de borda de subida",
    inputs: [{ name: "CLK", dataType: "BOOL", description: "Sinal" }],
    outputs: [{ name: "Q", dataType: "BOOL", description: "Pulso de 1 ciclo" }],
  },
  F_TRIG: {
    name: "F_TRIG",
    description: "Detector de borda de descida",
    inputs: [{ name: "CLK", dataType: "BOOL", description: "Sinal" }],
    outputs: [{ name: "Q", dataType: "BOOL", description: "Pulso de 1 ciclo" }],
  },
  SR: {
    name: "SR",
    description: "Biestável com set dominante",
    inputs: [
      { name: "S1", dataType: "BOOL", description: "Set (dominante)" },
      { name: "R", dataType: "BOOL", description: "Reset" },
    ],
    outputs: [{ name: "Q1", dataType: "BOOL", description: "Saída" }],
  },
  RS: {
    name: "RS",
    description: "Biestável com reset dominante",
    inputs: [
      { name: "S", dataType: "BOOL", description: "Set" },
      { name: "R1", dataType: "BOOL", description: "Reset (dominante)" },
    ],
    outputs: [{ name: "Q1", dataType: "BOOL", description: "Saída" }],
  },
};

export interface StdFunction {
  name: string;
  description: string;
  /** Número mínimo/máximo de argumentos posicionais. */
  minArgs: number;
  maxArgs: number;
  /** "ARG" = mesmo tipo do 1º argumento numérico. */
  returnType: "BOOL" | "REAL" | "DINT" | "ARG";
  signature: string;
}

export const STANDARD_FUNCTIONS: Record<string, StdFunction> = {
  ABS: {
    name: "ABS",
    description: "Valor absoluto",
    minArgs: 1,
    maxArgs: 1,
    returnType: "ARG",
    signature: "ABS(IN)",
  },
  SQRT: {
    name: "SQRT",
    description: "Raiz quadrada",
    minArgs: 1,
    maxArgs: 1,
    returnType: "REAL",
    signature: "SQRT(IN)",
  },
  MIN: {
    name: "MIN",
    description: "Menor valor",
    minArgs: 2,
    maxArgs: 8,
    returnType: "ARG",
    signature: "MIN(IN1, IN2)",
  },
  MAX: {
    name: "MAX",
    description: "Maior valor",
    minArgs: 2,
    maxArgs: 8,
    returnType: "ARG",
    signature: "MAX(IN1, IN2)",
  },
  LIMIT: {
    name: "LIMIT",
    description: "Limita IN entre MN e MX",
    minArgs: 3,
    maxArgs: 3,
    returnType: "ARG",
    signature: "LIMIT(MN, IN, MX)",
  },
  SEL: {
    name: "SEL",
    description: "Seleciona IN0 (G=FALSE) ou IN1 (G=TRUE)",
    minArgs: 3,
    maxArgs: 3,
    returnType: "ARG",
    signature: "SEL(G, IN0, IN1)",
  },
  TRUNC: {
    name: "TRUNC",
    description: "Parte inteira",
    minArgs: 1,
    maxArgs: 1,
    returnType: "DINT",
    signature: "TRUNC(IN)",
  },
  INT_TO_REAL: {
    name: "INT_TO_REAL",
    description: "Converte inteiro em real",
    minArgs: 1,
    maxArgs: 1,
    returnType: "REAL",
    signature: "INT_TO_REAL(IN)",
  },
  REAL_TO_INT: {
    name: "REAL_TO_INT",
    description: "Converte real em inteiro (arredonda)",
    minArgs: 1,
    maxArgs: 1,
    returnType: "DINT",
    signature: "REAL_TO_INT(IN)",
  },
  BOOL_TO_INT: {
    name: "BOOL_TO_INT",
    description: "Converte BOOL em 0/1",
    minArgs: 1,
    maxArgs: 1,
    returnType: "DINT",
    signature: "BOOL_TO_INT(IN)",
  },
};

/** Avalia uma função padrão com os argumentos já resolvidos (execução determinística). */
export function evaluateStandardFunction(name: string, args: unknown[]): number | boolean {
  const n = (v: unknown): number => {
    if (typeof v === "boolean") return v ? 1 : 0;
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
  };
  switch (name.toUpperCase()) {
    case "ABS":
      return Math.abs(n(args[0]));
    case "SQRT":
      return n(args[0]) < 0 ? 0 : Math.sqrt(n(args[0]));
    case "MIN":
      return Math.min(...args.map(n));
    case "MAX":
      return Math.max(...args.map(n));
    case "LIMIT":
      return Math.min(Math.max(n(args[1]), n(args[0])), n(args[2]));
    case "SEL":
      return n(args[0] ? args[2] : args[1]);
    case "TRUNC":
      return Math.trunc(n(args[0]));
    case "INT_TO_REAL":
      return n(args[0]);
    case "REAL_TO_INT":
      return Math.round(n(args[0]));
    case "BOOL_TO_INT":
      return args[0] ? 1 : 0;
    default:
      return 0;
  }
}

/**
 * Converte literal TIME IEC (`T#1h2m3s500ms`, `TIME#2.5s`) em milissegundos.
 * Devolve `null` se o literal for inválido (nunca um valor presumido).
 */
export function parseIecTimeMs(literal: string): number | null {
  const m = /^(?:T|TIME)#(.+)$/i.exec(literal.trim());
  if (!m) return null;
  const body = m[1].replace(/_/g, "").toLowerCase();
  const re = /(\d+(?:\.\d+)?)(ms|d|h|m|s)/g;
  let total = 0;
  let consumed = 0;
  let match: RegExpExecArray | null;
  const factor: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000, ms: 1 };
  while ((match = re.exec(body)) !== null) {
    total += Number(match[1]) * factor[match[2]];
    consumed += match[0].length;
  }
  if (consumed === 0 || consumed !== body.length) return null;
  return Math.round(total);
}
