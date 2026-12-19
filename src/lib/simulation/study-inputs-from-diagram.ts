// Entradas dos estudos elétricos lidas do UNIFILAR do projeto.
//
// Nada é presumido em silêncio: o que o diagrama não informa fica em branco
// (pendente) e é listado em `missing`; valores típicos usados (ex.: corrente
// de partida ≈ 7·In) aparecem em `notes` como premissa.
import type { DiagramDoc, DiagramNode } from "@/lib/diagram/schema";
import { analyzeNetwork } from "@/lib/diagram/connection/network-calculation";
import { analyzeArcFlash } from "@/lib/diagram/connection/arc-flash";
import {
  nodeDisplayName,
  sizeDiagramCables,
  systemLineVoltage,
} from "@/lib/diagram/connection/cable-sizing";
import { buildMotorFleet } from "@/lib/simulation/motor-fleet";
import type { StudyKind } from "@/lib/simulation/electrical-study-compute";

export interface StudySource {
  id: string;
  label: string;
  /** Valores dos campos do formulário (string vazia = pendente). */
  values: Record<string, string>;
  /** Equipamentos do unifilar usados. */
  equipmentIds: string[];
  notes: string[];
}

function num(n: DiagramNode | undefined, key: string): number | undefined {
  if (!n) return undefined;
  const v = (n.params as Record<string, unknown>)[key];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}
function str(n: DiagramNode | undefined, key: string): string | undefined {
  if (!n) return undefined;
  const v = (n.params as Record<string, unknown>)[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}
const s = (v: number | undefined, digits = 2): string =>
  v === undefined ? "" : String(Math.round(v * 10 ** digits) / 10 ** digits);

const unifilarNodes = (doc: DiagramDoc) =>
  Object.values(doc.nodes).filter((n) => n.sheet === "unifilar");

/** Disjuntor imediatamente a montante (subindo pelas ligações de potência). */
function upstreamBreaker(doc: DiagramDoc, startId: string): DiagramNode | undefined {
  const parents = new Map<string, string[]>();
  for (const e of Object.values(doc.edges)) {
    if (e.kind !== "power" || e.sheet !== "unifilar") continue;
    const list = parents.get(e.target);
    if (list) list.push(e.source);
    else parents.set(e.target, [e.source]);
  }
  const seen = new Set<string>([startId]);
  let frontier = parents.get(startId) ?? [];
  for (let depth = 0; depth < 30 && frontier.length; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (seen.has(id)) continue;
      seen.add(id);
      const n = doc.nodes[id];
      if (n?.params.kind === "breaker") return n;
      next.push(...(parents.get(id) ?? []));
    }
    frontier = next;
  }
  return undefined;
}

export function studySourcesFromDiagram(doc: DiagramDoc, kind: StudyKind): StudySource[] {
  const nodes = unifilarNodes(doc);
  const net = doc.metadata.network;
  switch (kind) {
    case "short_circuit": {
      const breakers = nodes.filter((n) => n.params.kind === "breaker");
      return nodes
        .filter((n) => n.params.kind === "transformer")
        .map((t) => {
          const notes: string[] = [];
          const uk = num(t, "uk_pct");
          if (uk === undefined) notes.push("uk de placa não informado no transformador.");
          if (!net?.earthing) notes.push("Esquema de aterramento não informado (dados da rede).");
          const withIcu = breakers.filter((b) => num(b, "icc_kA") !== undefined);
          return {
            id: t.id,
            label: `${nodeDisplayName(t)} — ${s(num(t, "kVA"), 0) || "?"} kVA`,
            values: {
              power_kVA: s(num(t, "kVA"), 1),
              secondary_V: s(num(t, "secondary_V"), 0),
              impedance_pct: s(uk),
              voltage_V: s(num(t, "secondary_V"), 0),
              vector: str(t, "vector") ?? "",
              earthing: net?.earthing ?? "",
            },
            equipmentIds: [t.id, ...withIcu.map((b) => b.id)],
            notes,
          };
        });
    }
    case "selectivity": {
      const network = analyzeNetwork(doc);
      const out: StudySource[] = [];
      for (const down of nodes.filter((n) => n.params.kind === "breaker")) {
        const up = upstreamBreaker(doc, down.id);
        if (!up) continue;
        const ik = network.nodes[down.id]?.Ik3max_kA;
        const notes: string[] = [];
        if (ik === undefined)
          notes.push("Curto no ponto do jusante indeterminado (dados da rede/cabos).");
        out.push({
          id: `${up.id}>${down.id}`,
          label: `${nodeDisplayName(up)} → ${nodeDisplayName(down)}`,
          values: {
            upRating: s(num(up, "in_A")),
            upCurve: str(up, "curve") ?? "",
            downRating: s(num(down, "in_A")),
            downCurve: str(down, "curve") ?? "",
            fault: ik === undefined ? "" : s(ik * 1000, 0),
          },
          equipmentIds: [up.id, down.id],
          notes,
        });
      }
      return out;
    }
    case "arc_flash": {
      const network = analyzeNetwork(doc);
      const report = analyzeArcFlash(doc, network);
      return report.boards.map((b) => {
        const notes: string[] = [];
        if (b.pendingReason) notes.push(b.pendingReason);
        if (b.durationCapped)
          notes.push("Tempo limitado a 2 s: a proteção não garante disparo na corrente de arco.");
        if (b.clearingTime_s !== undefined)
          notes.push(
            "Tempo = máximo da faixa do disjuntor de montante na corrente de arco (IEEE 1584 §9.10.4).",
          );
        return {
          id: b.boardId,
          label: b.name,
          values: {
            ik_kA: s(b.Ibf_kA),
            voltage_kV: b.voltage_V === undefined ? "" : s(b.voltage_V / 1000, 3),
            clearing: s(b.clearingTime_s, 3),
            working: String(b.workingDistance_mm),
            gap: String(b.gap_mm),
            equipment: b.equipment,
            grounded: net?.earthing === "IT" ? "no" : net?.earthing ? "yes" : "",
          },
          equipmentIds: [b.boardId, ...(b.protectiveId ? [b.protectiveId] : [])],
          notes,
        };
      });
    }
    case "thermal": {
      return buildMotorFleet(doc).map((m) => {
        const node = doc.nodes[m.nodeId];
        const declaredIn = num(node, "fla_A") ?? num(node, "current_A");
        const relay = m.chain.thermalRelayId ? doc.nodes[m.chain.thermalRelayId] : undefined;
        const notes: string[] = [];
        if (declaredIn === undefined)
          notes.push(
            "In calculada pela potência com η e cos φ típicos (informe a corrente de placa).",
          );
        const method = m.config.startMethod;
        let factor: number | undefined;
        if (method === "DOL" || method === "REVERSING") factor = 7;
        else if (method === "STAR_DELTA") factor = 7 / 3;
        if (factor !== undefined)
          notes.push(
            `Corrente de partida ≈ ${method === "STAR_DELTA" ? "7/3" : "7"} × In (típica — confira o Ip/In da placa).`,
          );
        else notes.push("Partida por inversor/soft-starter: informe a corrente limitada ajustada.");
        notes.push("Tempo de partida não está no diagrama: informe o medido/estimado da carga.");
        if (!relay)
          notes.push("Ramal sem relé térmico desenhado: informe a classe do relé/disjuntor-motor.");
        return {
          id: m.nodeId,
          label: `${m.config.tag} — ${s(m.config.power_kW, 2)} kW (${method})`,
          values: {
            In: s(m.config.In_A, 1),
            Istart: factor === undefined ? "" : s(m.config.In_A * factor, 1),
            duration: "",
            tripClass: relay ? (str(relay, "trip_class")?.toUpperCase() ?? "") : "",
            relaySetting: s(num(relay, "in_A"), 1),
          },
          equipmentIds: [m.nodeId, ...(relay ? [relay.id] : [])],
          notes,
        };
      });
    }
    case "voltage_drop": {
      const report = sizeDiagramCables(doc);
      const lineV = systemLineVoltage(doc);
      return report.rows
        .filter((r) => r.Ib_A > 0)
        .map((r) => {
          const notes: string[] = [];
          if (r.length_m === undefined) notes.push("Comprimento do cabo não informado.");
          if (r.section_mm2 === undefined) notes.push("Seção do cabo não informada.");
          if (lineV === undefined) notes.push("Sem fonte com tensão no diagrama.");
          const V = lineV === undefined ? undefined : r.threePhase ? lineV : lineV / Math.sqrt(3);
          const edge = doc.edges[r.edgeId];
          return {
            id: r.edgeId,
            label: r.name,
            values: {
              current: s(r.Ib_A, 1),
              length: s(r.length_m, 1),
              cable: s(r.section_mm2, 1),
              voltage: s(V, 0),
              phases: r.threePhase ? "3" : "1",
              method: r.installation,
              temp: s(net?.ambientTemp_C, 0),
              grouped: String(edge?.cable?.groupedCircuits ?? 1),
              breaker: s(r.protection_A, 1),
            },
            equipmentIds: [edge?.source, edge?.target].filter((x): x is string => Boolean(x)),
            notes,
          };
        });
    }
    default:
      return [];
  }
}
