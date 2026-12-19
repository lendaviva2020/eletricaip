/**
 * Driver do ciclo de simulação do SCADA (configurável), montado uma vez no layout.
 *
 * Antes o `setInterval` vivia dentro do `ScadaHeader`: se o cabeçalho saísse
 * da árvore (ou re-renderizasse), o ciclo parava/reiniciava junto. Aqui o
 * ciclo fica desacoplado da UI e não assina o store (usa `getState`), então
 * não provoca re-render de componente algum.
 */
import { useEffect } from "react";
import { useScadaStore } from "@/lib/scada/scada-store";
import { isDocumentHidden } from "@/lib/utils/visibility";
import { effectiveScanCycleMs } from "@/lib/scada/supervisory-settings";

export function useScadaSimTick(): void {
  // Ciclo configurável em SCADA → Configurações (antes fixo em 1 s e a
  // configuração não tinha efeito).
  const cycleMs = useScadaStore((s) => effectiveScanCycleMs(s.settings.scanCycleMs));
  useEffect(() => {
    const id = setInterval(() => {
      if (isDocumentHidden()) return; // não simular com a aba oculta
      useScadaStore.getState().tickSimulation();
    }, cycleMs);
    return () => clearInterval(id);
  }, [cycleMs]);
}

/** Componente invisível que roda o ciclo: montado onde a tela supervisória aparece. */
export function ScadaSimTickDriver(): null {
  useScadaSimTick();
  return null;
}
