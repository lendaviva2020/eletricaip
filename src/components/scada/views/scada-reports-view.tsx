// SCADA SUPERVISÓRIO — Relatório da sessão
// Só o que o supervisório realmente tem: equipamentos do projeto com a última
// leitura publicada, alarmes e registros desta sessão. Nada de volume, energia,
// pH, turbidez, limite regulatório, data ou registro profissional inventados;
// sem leitura aparece "—". Assinaturas ficam em branco para preenchimento.

import { useMemo } from "react";
import { FileText, Printer, DownloadSimple } from "@phosphor-icons/react";
import { useScadaStore } from "@/lib/scada/scada-store";
import { csvCell } from "./scada-alarms-view";
import type { AlarmSeverity, EquipmentTelemetry } from "@/lib/scada/types";

const PRIORITIES: AlarmSeverity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"];

function reading(value: number, unit: string, digits = 1): string {
  return Number.isFinite(value) && value > 0 ? `${value.toFixed(digits)} ${unit}` : "—";
}

export function buildSessionReportCsv(equipments: EquipmentTelemetry[]): string {
  const header = ["Tag", "Equipamento", "Área", "Estado", "Corrente (A)", "Potência (kW)"];
  const lines = equipments.map((eq) =>
    [
      eq.tag,
      eq.name,
      eq.designation ?? "",
      eq.status,
      eq.currentA > 0 ? eq.currentA.toFixed(1) : "",
      eq.powerKw > 0 ? eq.powerKw.toFixed(1) : "",
    ]
      .map(csvCell)
      .join(";"),
  );
  return [header.map(csvCell).join(";"), ...lines].join("\r\n");
}

export function ScadaReportsView() {
  const projectName = useScadaStore((s) => s.currentProjectName);
  const equipmentsMap = useScadaStore((s) => s.equipments);
  const alarms = useScadaStore((s) => s.alarms);
  const auditLogs = useScadaStore((s) => s.auditLogs);

  const equipments = useMemo(
    () =>
      Object.values(equipmentsMap)
        .filter((e): e is EquipmentTelemetry => Boolean(e && e.id && e.tag))
        .sort((a, b) => a.tag.localeCompare(b.tag, "pt-BR")),
    [equipmentsMap],
  );
  const byPriority = useMemo(() => {
    const out = Object.fromEntries(PRIORITIES.map((p) => [p, 0])) as Record<AlarmSeverity, number>;
    for (const a of alarms) out[a.priority] += 1;
    return out;
  }, [alarms]);
  const generatedAt = useMemo(() => new Date().toLocaleString("pt-BR"), []);

  const downloadCsv = () => {
    const blob = new Blob([`\uFEFF${buildSessionReportCsv(equipments)}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "relatorio-supervisorio.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 flex flex-col p-4 overflow-y-auto min-h-0 bg-[#080b11] text-zinc-200 space-y-4">
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-2">
          <FileText className="w-5 h-5 text-zinc-400" />
          <h2 className="text-sm font-mono font-bold uppercase text-white">Relatório da sessão</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 min-h-9 px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-mono text-xs border border-zinc-700"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimir / PDF</span>
          </button>
          <button
            onClick={downloadCsv}
            disabled={equipments.length === 0}
            className="flex items-center gap-1.5 min-h-9 px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 font-mono text-xs border border-zinc-700"
          >
            <DownloadSimple className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-4 sm:p-8 max-w-4xl mx-auto w-full space-y-6 font-mono text-zinc-300 text-xs">
        <div className="border-b-2 border-zinc-700 pb-4 flex flex-wrap justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-white uppercase">Relatório do supervisório</h1>
            <p className="text-xs text-zinc-400 mt-0.5">Projeto: {projectName ?? "não definido"}</p>
          </div>
          <div className="text-[11px] text-zinc-400">Gerado em {generatedAt}</div>
        </div>

        <section className="space-y-2">
          <h3 className="text-xs font-bold text-white uppercase">Alarmes nesta sessão</h3>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {PRIORITIES.map((p) => (
              <div key={p} className="bg-zinc-900/90 border border-zinc-800 p-2 rounded">
                <span className="text-[10px] text-zinc-500 block">{p}</span>
                <span className="text-sm font-bold text-white">{byPriority[p]}</span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-zinc-500">
            Registros de operação nesta sessão: {auditLogs.length}. Indicadores de 24 h, 7 e 30 dias
            ficam na aba Alarmes → Indicadores.
          </p>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-bold text-white uppercase">Equipamentos</h3>
          {equipments.length === 0 ? (
            <p className="text-zinc-500" data-testid="report-empty">
              O projeto ainda não tem equipamentos no diagrama.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left border-collapse border border-zinc-800 text-[11px]">
                <thead>
                  <tr className="bg-zinc-900 border-b border-zinc-800 text-[10px] uppercase text-zinc-400">
                    <th className="p-2">Tag</th>
                    <th className="p-2">Equipamento</th>
                    <th className="p-2">Estado</th>
                    <th className="p-2">Corrente</th>
                    <th className="p-2">Potência</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {equipments.map((eq) => (
                    <tr key={eq.id}>
                      <td className="p-2 font-bold text-white">{eq.tag}</td>
                      <td className="p-2">{eq.name}</td>
                      <td className="p-2">{eq.status}</td>
                      <td className="p-2">{reading(eq.currentA, "A")}</td>
                      <td className="p-2">{reading(eq.powerKw, "kW")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="pt-8 border-t border-zinc-800 grid grid-cols-1 sm:grid-cols-2 gap-8 text-center">
          <div>
            <div className="border-b border-zinc-600 h-6" />
            <div className="text-[10px] text-zinc-500 pt-1">Responsável técnico e registro</div>
          </div>
          <div>
            <div className="border-b border-zinc-600 h-6" />
            <div className="text-[10px] text-zinc-500 pt-1">Operação</div>
          </div>
        </div>
      </div>
    </div>
  );
}
