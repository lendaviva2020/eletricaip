// SCADA SUPERVISÓRIO — Comunicação
// Mostra SÓ o estado real dos drivers do projeto. O app web não abre conexão
// de campo (Modbus/OPC UA/MQTT): a comunicação real roda no ElétricAi Runtime
// instalado no gateway. Nada de "CONECTADO", latência, tráfego ou gateway
// inventados — sem driver, a tela diz que não há driver.

import { Link } from "@tanstack/react-router";
import { PlugsConnected, HardDrives, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { useScadaStore } from "@/lib/scada/scada-store";
import type { CommunicationGatewayStatus } from "@/lib/scada/types";
import { cn } from "@/lib/utils";

type DriverState = CommunicationGatewayStatus["opcua"]["status"];

function StatusBadge({ status }: { status: DriverState }) {
  const map: Record<DriverState, { label: string; cls: string }> = {
    CONNECTED: {
      label: "Conectado",
      cls: "text-emerald-300 bg-emerald-500/10 border-emerald-500/30",
    },
    ERROR: { label: "Erro", cls: "text-red-300 bg-red-500/10 border-red-500/30" },
    DISCONNECTED: { label: "Não configurado", cls: "text-zinc-300 bg-zinc-800 border-zinc-700" },
  };
  const m = map[status];
  return (
    <span
      className={cn(
        "flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded border",
        m.cls,
      )}
    >
      {status === "CONNECTED" ? (
        <CheckCircle className="w-3 h-3" />
      ) : (
        <WarningCircle className="w-3 h-3" />
      )}
      {m.label}
    </span>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-zinc-500">{label}</span>
      <span className="text-zinc-200 truncate">{value}</span>
    </div>
  );
}

export function ScadaCommunicationView() {
  const g = useScadaStore((s) => s.gatewayStatus);
  const telemetry = useScadaStore((s) => s.gatewayTelemetry);

  const cards: Array<{ title: string; status: DriverState; rows: Array<[string, string]> }> = [
    {
      title: "OPC UA",
      status: g.opcua.status,
      rows:
        g.opcua.status === "DISCONNECTED"
          ? []
          : [
              ["Endpoint", g.opcua.endpoint],
              ["Itens monitorados", String(g.opcua.subscriptions)],
              ["Erro", g.opcua.lastError ?? "—"],
            ],
    },
    {
      title: "Modbus TCP",
      status: g.modbus.status,
      rows:
        g.modbus.status === "DISCONNECTED"
          ? []
          : [
              ["Host / porta", `${g.modbus.host}:${g.modbus.port}`],
              ["Unit ID", String(g.modbus.unitId)],
              ["Requisições", String(g.modbus.requestsCount)],
            ],
    },
    {
      title: "MQTT",
      status: g.mqtt.status,
      rows:
        g.mqtt.status === "DISCONNECTED"
          ? []
          : [
              ["Broker", g.mqtt.broker],
              ["Tópicos", String(g.mqtt.subscribedTopics.length)],
              ["Mensagens recebidas", String(g.mqtt.messagesRx)],
            ],
    },
  ];

  return (
    <div className="flex-1 flex flex-col p-4 overflow-y-auto min-h-0 bg-[#080b11] text-zinc-200 space-y-4">
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <PlugsConnected className="w-5 h-5 text-zinc-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-mono font-bold uppercase text-white">
              Comunicação de campo
            </h2>
            <p className="text-[11px] text-zinc-400">
              O navegador não fala com equipamentos. A comunicação real roda no ElétricAi Runtime
              instalado no gateway da planta.
            </p>
          </div>
        </div>
        <Link
          to="/settings/edge-fleet"
          className="flex items-center gap-1.5 min-h-9 px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-mono text-xs font-semibold border border-zinc-700"
        >
          <HardDrives className="w-3.5 h-3.5" />
          <span>Gateways</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {cards.map((c) => (
          <div
            key={c.title}
            className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-4 space-y-3"
            data-testid={`driver-${c.title}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono font-bold text-white uppercase">{c.title}</span>
              <StatusBadge status={c.status} />
            </div>
            {c.rows.length === 0 ? (
              <p className="text-[11px] text-zinc-500">Nenhum driver configurado neste projeto.</p>
            ) : (
              <div className="bg-zinc-900/90 rounded p-2.5 space-y-1.5 font-mono text-[11px] border border-zinc-800">
                {c.rows.map(([label, value]) => (
                  <Row key={label} label={label} value={value} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-4 space-y-2 text-[11px] font-mono">
        <div className="flex items-center gap-2 text-xs font-bold uppercase text-white">
          <HardDrives className="w-4 h-4 text-zinc-400" />
          Gateway (store-and-forward)
        </div>
        {telemetry ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Row label="Gateway" value={telemetry.gatewayId} />
            <Row
              label="Pendentes de envio"
              value={String(telemetry.bufferStatus?.pendingUploadCount ?? 0)}
            />
            <Row
              label="Latência"
              value={
                typeof telemetry.networkLatencyMs === "number"
                  ? `${telemetry.networkLatencyMs.toFixed(1)} ms`
                  : "—"
              }
            />
          </div>
        ) : (
          <p className="text-zinc-500">Nenhum gateway enviou dados para este projeto.</p>
        )}
      </div>
    </div>
  );
}
