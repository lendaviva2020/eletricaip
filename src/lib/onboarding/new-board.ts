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

/** Dados pedidos pelo assistente. Tudo opcional, exceto o formato (A3 por padrão). */
export const NewBoardSetupSchema = z.object({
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
            title: "Diagrama unifilar",
          },
        ],
        titleBlock,
      },
    },
  });
  return DiagramDocSchema.parse(base);
}

/** Estado do formulário do assistente (tudo texto, como vem da tela). */
export interface BoardFormState {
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
