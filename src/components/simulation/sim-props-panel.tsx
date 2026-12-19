// Painel de propriedades do modo Simulação: o motor simulado escolhido (do
// unifilar) com a cadeia de proteção, dados de placa usados pelo modelo e o
// estado atual. Nada aqui comanda equipamento real.
import { useMemo } from "react";
import { useMotorControlStore } from "@/lib/simulation/motor-control-store";
import { useSafetyStore } from "@/lib/simulation/safety-core";
import { useDiagramStore } from "@/lib/diagram/store";
import { nodeDisplayName } from "@/lib/diagram/connection/cable-sizing";

const STATE_LABEL: Record<string, string> = {
  STOPPED: "Parado",
  STARTING: "Partindo",
  RUNNING: "Ligado",
  STOPPING: "Parando",
  TRIPPED: "Desarmado",
};

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/30 py-1 text-[11px]">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right font-mono">{v}</span>
    </div>
  );
}

export function SimPropsPanel() {
  const fleet = useMotorControlStore((s) => s.fleet);
  const drives = useMotorControlStore((s) => s.drives);
  const ticking = useMotorControlStore((s) => s.ticking);
  const emergency = useSafetyStore((s) => s.emergencyLatched);
  const doc = useDiagramStore((s) => s.doc);
  const selectedIds = useDiagramStore((s) => s.selectedNodeIds);

  // Motor escolhido no unifilar (seleção) ou o primeiro da frota.
  const motor = useMemo(
    () => fleet.find((m) => selectedIds.includes(m.nodeId)) ?? fleet[0],
    [fleet, selectedIds],
  );

  const name = (id: string | undefined) => {
    if (!id) return "—";
    const n = doc.nodes[id];
    return n ? nodeDisplayName(n) : id;
  };

  return (
    <div className="space-y-4 p-3" data-testid="sim-props-panel">
      <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
        Simulação local — dados ilustrativos, sem comando de campo.
      </div>
      <div>
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Estado
        </p>
        <Row k="Simulação" v={emergency ? "Emergência travada" : ticking ? "Rodando" : "Parada"} />
        <Row k="Motores no unifilar" v={String(fleet.length)} />
      </div>
      {!motor ? (
        <p className="text-xs text-muted-foreground">
          Sem motor no unifilar. Desenhe um ramal de motor para ver aqui a cadeia de proteção e o
          estado simulado.
        </p>
      ) : (
        <>
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Motor {motor.config.tag}
            </p>
            <Row k="Potência" v={`${motor.config.power_kW} kW`} />
            <Row k="Tensão" v={`${motor.config.voltage_V} V`} />
            <Row k="In (placa/estimada)" v={`${motor.config.In_A.toFixed(1)} A`} />
            <Row k="Partida" v={motor.config.startMethod} />
            <Row
              k="Relé térmico"
              v={`${motor.config.thermalSetting_A.toFixed(1)} A · classe ${motor.config.thermalClass}`}
            />
            <Row
              k="Disjuntor"
              v={`${motor.config.breakerIn_A} A · curva ${motor.config.breakerCurve}`}
            />
          </div>
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Cadeia do ramal
            </p>
            <Row k="Disjuntor" v={name(motor.chain.breakerId)} />
            <Row
              k="Contator(es)"
              v={
                motor.chain.contactorIds?.length
                  ? motor.chain.contactorIds.map(name).join(", ")
                  : name(motor.chain.contactorId)
              }
            />
            <Row k="Relé térmico" v={name(motor.chain.thermalRelayId)} />
            <Row k="Inversor/soft" v={name(motor.chain.driveId)} />
          </div>
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Agora
            </p>
            {(() => {
              const d = drives[motor.config.id];
              return (
                <>
                  <Row k="Estado" v={STATE_LABEL[d?.runState ?? "STOPPED"]} />
                  <Row k="Rotação" v={d ? `${Math.round(d.speed_rpm)} rpm` : "—"} />
                  <Row k="Corrente" v={d ? `${d.current_A.toFixed(1)} A` : "—"} />
                  <Row k="Enrolamento" v={d ? `${d.winding_C.toFixed(0)} °C` : "—"} />
                  <Row k="Imagem térmica θ" v={d ? d.thermalTheta.toFixed(2) : "—"} />
                  {d?.fault && (
                    <p className="mt-1 text-[11px] text-destructive">{d.fault.message}</p>
                  )}
                </>
              );
            })()}
          </div>
          {motor.issues.length > 0 && (
            <ul className="space-y-1 text-[11px] text-amber-600 dark:text-amber-400">
              {motor.issues.map((i) => (
                <li key={i}>• {i}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
