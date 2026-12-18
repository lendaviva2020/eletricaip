// SCADA — Ciclo de simulação (1 s), extraído do store para um módulo próprio.
// Função PURA: recebe o snapshot do estado e devolve o patch a aplicar (ou
// null quando nada muda). Comportamento idêntico ao que era inline no store;
// o `get()` no momento do tique já é o estado mais recente (sem escrita
// concorrente no mesmo tique), então computar do snapshot equivale ao antigo
// `set((s) => …)`.

import type { ScadaState } from "./scada-store";
import type { HistoricalSample, ScadaTrendPoint } from "./types";
import {
  capHistoricalBuffer,
  mapEngineAlarms,
  mergeAlarmLists,
  scadaAlarmEngine,
} from "./scada-core";

/** Máximo de tags numéricos gravados em cada ponto de tendência. */
export const MAX_TRENDED_TAGS = 64;

export function computeScadaTick(state: ScadaState, now: number): Partial<ScadaState> | null {
  if (!state.isSimulationMode || state.estopActive) {
    return { systemTime: now };
  }

  // Métricas reais a partir dos equipamentos canônicos (nunca inventadas).
  {
    let activePower = 0;
    let activeFlow = 0;
    const updatedTags = { ...state.tags };
    const newSamples: HistoricalSample[] = [];

    for (const eq of Object.values(state.equipments)) {
      if (eq && eq.status === "RUNNING") {
        activePower += eq.powerKw || 0;
        activeFlow += eq.flowRateM3h || 0;
      }
    }

    // Valores de tag NÃO são inventados: um tag só muda quando uma fonte publica.
    for (const key of Object.keys(updatedTags)) {
      if (!updatedTags[key]) continue;
      scadaAlarmEngine.evaluateTag(updatedTags[key], now);
    }

    const mappedAlarms = mapEngineAlarms(scadaAlarmEngine.getActiveInstances());

    // Ponto de tendência = valor PUBLICADO de cada tag numérico neste instante
    // (sem nível/pressão/vazão de planta inventados). Limitado para não crescer
    // sem fim em projetos grandes.
    const customerPoint: ScadaTrendPoint = {
      timestamp: now,
      totalFlow: +activeFlow.toFixed(1),
      powerKw: +activePower.toFixed(1),
    };
    let trended = 0;
    for (const tag of Object.values(updatedTags)) {
      if (trended >= MAX_TRENDED_TAGS) break;
      if (tag && typeof tag.value === "number" && Number.isFinite(tag.value)) {
        customerPoint[tag.name] = tag.value;
        trended += 1;
      }
    }

    return {
      systemTime: now,
      totalFlowM3h: +activeFlow.toFixed(1),
      totalPowerKw: +activePower.toFixed(1),
      trendHistory: [...state.trendHistory.slice(-119), customerPoint],
      tags: updatedTags,
      alarms: mergeAlarmLists(mappedAlarms, state.alarms),
      bufferedHistoricalSamples: capHistoricalBuffer([
        ...state.bufferedHistoricalSamples,
        ...newSamples,
      ]),
    };
  }
}
