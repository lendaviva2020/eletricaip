// Assistente "Novo prontuário / quadro" — PURO.
//
// Monta o diagrama inicial de um projeto novo: folha de desenho (A3 por
// padrão) com moldura, carimbo preenchido com o que o usuário informou e os
// dados da rede pedidos logo no início (aterramento, S"k da concessionária…).
// Opcionalmente inclui um quadro de EXEMPLO realista e rotulado: todos os
// valores nominais entram como NÃO CONFIRMADOS (o diagnóstico cobra e a
// emissão da revisão fica bloqueada até o engenheiro conferir).
//
// Nada aqui é inventado como dado do cliente: campo vazio fica vazio.
import { z } from "zod";
import { createEmptyDoc, makeEdge, makeNode } from "@/lib/diagram/model";
import {
  DiagramDocSchema,
  DrawingFormatSchema,
  NetworkSettingsSchema,
  type DiagramDoc,
  type DiagramNode,
  type NetworkSettings,
  type NodeKind,
  type NodeParams,
  type TitleBlock,
} from "@/lib/diagram/schema";
import { DEFAULT_PAGE_ID } from "@/lib/diagram/pages";
import { assignKitTags, buildStarterKit } from "@/lib/diagram/starter-kits";
import { markAllUnconfirmed } from "@/lib/diagram/unconfirmed-params";

/** Texto opcional do formulário: aparado; vazio vira ausente (nunca "a informar"). */
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .optional()
    .transform((v) => {
      const t = v?.trim();
      return t ? t : undefined;
    });

export const BoardTemplateSchema = z.enum(["empty", "example"]);
export type BoardTemplate = z.infer<typeof BoardTemplateSchema>;

/** Dados pedidos pelo assistente. Tudo opcional, exceto o formato (A3 por padrão). */
export const NewBoardSetupSchema = z.object({
  template: BoardTemplateSchema.default("empty"),
  format: DrawingFormatSchema.default("A3"),
  titleBlock: z
    .object({
      company: optionalText(120),
      site: optionalText(120),
      drawingNumber: optionalText(60),
      responsible: optionalText(120),
      registration: optionalText(60),
    })
    .prefault({}),
  network: NetworkSettingsSchema.prefault({}),
});
export type NewBoardSetup = z.input<typeof NewBoardSetupSchema>;

/** Rótulo usado em cada equipamento do exemplo (aparece nas notas do painel). */
export const EXAMPLE_NOTE = "Exemplo — substitua pelos dados de placa do seu quadro";
export const EXAMPLE_PAGE_TITLE = "Exemplo — confira e substitua os dados";

/** Data de hoje no formato do carimbo (dd/mm/aaaa). */
export function titleBlockDate(now: Date): string {
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${now.getFullYear()}`;
}

function compactNetwork(network: NetworkSettings): NetworkSettings | undefined {
  const entries = Object.entries(network).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as NetworkSettings) : undefined;
}

function compactTitleBlock(block: TitleBlock): TitleBlock {
  return Object.fromEntries(
    Object.entries(block).filter(([, v]) => typeof v === "string" && v.length > 0),
  ) as TitleBlock;
}

/** Valores do exemplo (típicos de catálogo), sempre marcados como não confirmados. */
function exampleParams(kind: NodeKind, extra: Record<string, unknown> = {}): NodeParams {
  const base: Partial<Record<NodeKind, Record<string, unknown>>> = {
    breaker: { in_A: 20, curve: "D", poles: 3 },
    contactor: { in_A: 18, coil_V: 24 },
    thermal_relay: { in_A: 15.2, trip_class: "10A" },
    motor: { power_kW: 7.5, voltage_V: 380, startMethod: "DOL" },
  };
  const params = { kind, ...(base[kind] ?? {}), ...extra };
  return { ...markAllUnconfirmed(params), notes: EXAMPLE_NOTE } as NodeParams;
}

function exampleNodesAndEdges(doc: DiagramDoc): DiagramDoc {
  const nodes: DiagramNode[] = [];
  const add = (
    kind: NodeKind,
    x: number,
    y: number,
    tag: string,
    extra: Record<string, unknown>,
  ) => {
    const n = makeNode({
      sheet: "unifilar",
      position: { x, y },
      label: tag,
      params: exampleParams(kind, { tag, ...extra }),
    });
    nodes.push(n);
    return n;
  };
  const tr = add("transformer", 400, 80, "T1", {
    kVA: 150,
    primary_V: 13800,
    secondary_V: 380,
    vector: "Dyn11",
  });
  const q0 = add("breaker", 400, 200, "Q0", { in_A: 250, curve: "C", poles: 3 });
  const w1 = add("busbar", 400, 320, "W1", { current_A: 250, voltage_V: 380 });
  const q2 = add("breaker", 600, 440, "Q2", { in_A: 16, curve: "C", poles: 3 });
  const load = add("load", 600, 560, "E1", { power_W: 3000, voltage_V: 380, fp: 0.92 });

  const edges = [
    makeEdge({ sheet: "unifilar", source: tr.id, target: q0.id, kind: "power" }),
    makeEdge({ sheet: "unifilar", source: q0.id, target: w1.id, kind: "power" }),
    makeEdge({ sheet: "unifilar", source: w1.id, target: q2.id, kind: "power" }),
    makeEdge({ sheet: "unifilar", source: q2.id, target: load.id, kind: "power" }),
  ];

  const withFixed: DiagramDoc = {
    ...doc,
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
  };
  // Partida direta completa (Q/K/F/M com próxima tag livre), derivada do barramento.
  const kit = assignKitTags(
    withFixed,
    buildStarterKit(
      "dol",
      { x: 240, y: 440 },
      "unifilar",
      (kind) => exampleParams(kind) as unknown as Record<string, unknown>,
    ),
  );
  const feederBreaker = kit.nodes[0];
  return {
    ...withFixed,
    nodes: {
      ...withFixed.nodes,
      ...Object.fromEntries(kit.nodes.map((n) => [n.id, n])),
    },
    edges: {
      ...withFixed.edges,
      ...Object.fromEntries(kit.edges.map((e) => [e.id, e])),
      ...(() => {
        const e = makeEdge({
          sheet: "unifilar",
          source: w1.id,
          target: feederBreaker.id,
          kind: "power",
        });
        return { [e.id]: e };
      })(),
    },
  };
}

/**
 * Diagrama inicial do projeto novo. Lança `ZodError` se a entrada for inválida
 * (o servidor valida antes; aqui é a segunda barreira).
 */
export function buildNewBoardDiagram(input: {
  projectName: string;
  client?: string;
  setup: NewBoardSetup;
  now?: Date;
}): DiagramDoc {
  const setup = NewBoardSetupSchema.parse(input.setup);
  const client = input.client?.trim() || undefined;
  const titleBlock = compactTitleBlock({
    ...setup.titleBlock,
    client,
    date: titleBlockDate(input.now ?? new Date()),
  });
  const network = compactNetwork(setup.network);

  const base = createEmptyDoc({
    metadata: {
      title: input.projectName.trim().slice(0, 160) || "Novo projeto",
      norms: ["NBR 5410"],
      ...(client ? { client } : {}),
      ...(network ? { network } : {}),
      drawing: {
        format: setup.format,
        showFrame: true,
        pages: [
          {
            id: DEFAULT_PAGE_ID,
            sheet: "unifilar",
            number: 1,
            title: setup.template === "example" ? EXAMPLE_PAGE_TITLE : "Diagrama unifilar",
          },
        ],
        titleBlock,
      },
    },
  });
  const doc = setup.template === "example" ? exampleNodesAndEdges(base) : base;
  return DiagramDocSchema.parse(doc);
}

/** Estado do formulário do assistente (tudo texto, como vem da tela). */
export interface BoardFormState {
  template: BoardTemplate;
  format: z.infer<typeof DrawingFormatSchema>;
  company: string;
  site: string;
  drawingNumber: string;
  responsible: string;
  registration: string;
  /** "" = não informado. */
  earthing: "" | NonNullable<NetworkSettings["earthing"]>;
  /** Texto livre; aceita vírgula decimal. "" = não informado. */
  utilityScc: string;
  overhead: "" | "yes" | "no";
  spda: "" | "yes" | "no";
}

export const EMPTY_BOARD_FORM: BoardFormState = {
  template: "empty",
  format: "A3",
  company: "",
  site: "",
  drawingNumber: "",
  responsible: "",
  registration: "",
  earthing: "",
  utilityScc: "",
  overhead: "",
  spda: "",
};

const triState = (v: "" | "yes" | "no"): boolean | undefined =>
  v === "yes" ? true : v === "no" ? false : undefined;

/** Número positivo digitado (vírgula ou ponto); inválido ou vazio = ausente. */
export function parsePositiveNumber(raw: string): number | undefined {
  const t = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Converte o formulário na entrada do servidor. S"k inválido é DESCARTADO
 * (o campo fica pendente no diagnóstico), nunca arredondado para um valor.
 */
export function boardSetupFromForm(form: BoardFormState): NewBoardSetup {
  const scc = parsePositiveNumber(form.utilityScc);
  return {
    template: form.template,
    format: form.format,
    titleBlock: {
      company: form.company,
      site: form.site,
      drawingNumber: form.drawingNumber,
      responsible: form.responsible,
      registration: form.registration,
    },
    network: {
      ...(form.earthing ? { earthing: form.earthing } : {}),
      ...(scc !== undefined && scc <= 100_000 ? { utilityScc_MVA: scc } : {}),
      ...(triState(form.overhead) !== undefined ? { overheadSupply: triState(form.overhead) } : {}),
      ...(triState(form.spda) !== undefined ? { lightningProtection: triState(form.spda) } : {}),
    },
  };
}

/** S"k digitado mas inválido (para avisar na tela). */
export function isUtilitySccInvalid(raw: string): boolean {
  if (!raw.trim()) return false;
  const n = parsePositiveNumber(raw);
  return n === undefined || n > 100_000;
}
