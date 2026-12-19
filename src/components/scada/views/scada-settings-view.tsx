// SCADA SUPERVISÓRIO — Configurações do supervisório
// Só o que tem efeito: ciclo de atualização da tela e alarme sonoro (ISA-18.2).
// Permissões são do servidor (papel na empresa), exibidas somente para leitura.

import { useState } from "react";
import { Gear, ShieldCheck, SpeakerHigh, Clock, FloppyDisk, Play } from "@phosphor-icons/react";
import { useScadaStore } from "@/lib/scada/scada-store";
import { useAlarmMgmtStore } from "@/lib/scada/alarm-management-store";
import {
  SCAN_CYCLE_OPTIONS,
  effectiveScanCycleMs,
  formatScanCycle,
} from "@/lib/scada/supervisory-settings";
import { playAlarmTone } from "@/components/scada/alarm-annunciator";
import { toast } from "sonner";

const ROLE_LABEL: Record<string, string> = {
  owner: "Proprietário",
  admin: "Administrador",
  engineer: "Engenheiro",
  operator: "Operador",
  viewer: "Visualizador",
};

export function ScadaSettingsView() {
  const settings = useScadaStore((s) => s.settings);
  const updateSettings = useScadaStore((s) => s.updateSettings);
  const muted = useScadaStore((s) => s.audioAlertMuted);
  const toggleMute = useScadaStore((s) => s.toggleAudioMute);
  const isDemo = useScadaStore((s) => s.isDemoProject);
  const role = useAlarmMgmtStore((s) => s.role);

  const [scanCycle, setScanCycle] = useState(effectiveScanCycleMs(settings.scanCycleMs));
  const [audioEnabled, setAudioEnabled] = useState(settings.audioAlarmsEnabled);
  const [audioVol, setAudioVol] = useState(settings.audioVolume);

  const dirty =
    scanCycle !== effectiveScanCycleMs(settings.scanCycleMs) ||
    audioEnabled !== settings.audioAlarmsEnabled ||
    audioVol !== settings.audioVolume;

  const handleSave = () => {
    updateSettings({
      scanCycleMs: scanCycle,
      audioAlarmsEnabled: audioEnabled,
      audioVolume: audioVol,
    });
    toast.success("Configurações do supervisório salvas neste navegador.");
  };

  const handleTest = () => {
    if (!playAlarmTone(audioVol)) {
      toast.error("Este navegador não permite tocar som. O alarme continua visual.");
    }
  };

  return (
    <div
      className="flex-1 flex flex-col p-3 sm:p-4 overflow-y-auto min-h-0 bg-[#080b11] text-zinc-200 space-y-4 max-w-4xl mx-auto w-full"
      data-testid="scada-settings-view"
    >
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-2 min-w-0">
          <Gear className="w-5 h-5 text-blue-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-mono font-bold uppercase text-white">
              Configurações do supervisório
            </h2>
            <p className="text-[11px] text-zinc-400 font-mono">
              Valem para este navegador. Nenhuma configuração envia comando ao campo.
            </p>
          </div>
        </div>

        <button
          onClick={handleSave}
          disabled={!dirty}
          className="flex items-center gap-1.5 px-3.5 h-9 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-mono text-xs font-semibold shadow-sm transition-colors"
          data-testid="scada-settings-save"
        >
          <FloppyDisk className="w-3.5 h-3.5" />
          <span>{dirty ? "Salvar alterações" : "Sem alterações"}</span>
        </button>
      </div>

      <section className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-4 space-y-3 font-mono text-xs">
        <h3 className="text-xs font-bold text-white uppercase flex items-center gap-2 border-b border-zinc-800 pb-2">
          <Clock className="w-4 h-4 text-cyan-400" />
          <span>Ciclo de atualização</span>
        </h3>
        <label className="text-[11px] text-zinc-400 block" htmlFor="scada-scan-cycle">
          Intervalo entre atualizações da tela, avaliação de alarmes e pontos de tendência
        </label>
        <select
          id="scada-scan-cycle"
          value={scanCycle}
          onChange={(e) => setScanCycle(effectiveScanCycleMs(Number(e.target.value)))}
          className="w-full sm:max-w-xs h-9 bg-zinc-900 border border-zinc-800 rounded px-3 text-white"
          data-testid="scada-scan-cycle"
        >
          {SCAN_CYCLE_OPTIONS.map((ms) => (
            <option key={ms} value={ms}>
              {formatScanCycle(ms)}
              {ms === 1000 ? " (padrão)" : ""}
            </option>
          ))}
        </select>
        <p className="text-[10px] text-zinc-500">
          Ciclos curtos deixam a tela mais viva e consomem mais do computador. A tendência guarda
          até 3600 pontos da sessão.
        </p>
      </section>

      <section className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-4 space-y-3 font-mono text-xs">
        <h3 className="text-xs font-bold text-white uppercase flex items-center gap-2 border-b border-zinc-800 pb-2">
          <SpeakerHigh className="w-4 h-4 text-amber-400" />
          <span>Alarme sonoro (ISA-18.2)</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="bg-zinc-900 border border-zinc-800 p-3 rounded-md flex items-center justify-between gap-3 cursor-pointer">
            <span>
              <span className="font-bold text-white block">Tocar som em alarme novo</span>
              <span className="text-[10px] text-zinc-500">
                Prioridade crítica ou alta, ainda não reconhecido
              </span>
            </span>
            <input
              type="checkbox"
              checked={audioEnabled}
              onChange={(e) => setAudioEnabled(e.target.checked)}
              className="w-5 h-5 accent-blue-600 shrink-0"
              data-testid="scada-audio-enabled"
            />
          </label>
          <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-md space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-white" htmlFor="scada-audio-volume">
                Volume
              </label>
              <span className="text-blue-400 font-bold">{audioVol}%</span>
            </div>
            <input
              id="scada-audio-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={audioVol}
              onChange={(e) => setAudioVol(Number(e.target.value))}
              disabled={!audioEnabled}
              className="w-full accent-blue-600 disabled:opacity-40"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleTest}
            disabled={!audioEnabled || audioVol === 0}
            className="flex items-center gap-1.5 h-9 px-3 rounded-md border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40"
            data-testid="scada-audio-test"
          >
            <Play className="w-3.5 h-3.5" /> Testar som
          </button>
          <button
            onClick={toggleMute}
            className="flex items-center gap-1.5 h-9 px-3 rounded-md border border-zinc-700 hover:bg-zinc-800"
          >
            {muted
              ? "Som silenciado no cabeçalho — reativar"
              : "Silenciar (mesmo botão do cabeçalho)"}
          </button>
        </div>
      </section>

      <section className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-4 space-y-2 font-mono text-xs">
        <h3 className="text-xs font-bold text-white uppercase flex items-center gap-2 border-b border-zinc-800 pb-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>Permissões</span>
        </h3>
        <p data-testid="scada-settings-role">
          Seu papel neste projeto:{" "}
          <strong className="text-white">
            {isDemo ? "projeto local (sem servidor)" : role ? (ROLE_LABEL[role] ?? role) : "—"}
          </strong>
        </p>
        <p className="text-[10px] text-zinc-500 leading-relaxed">
          Quem pode reconhecer, pôr na prateleira, tirar de serviço ou forçar tags é decidido no
          servidor pelo papel na empresa (Configurações → Equipe), não por esta tela.
        </p>
      </section>
    </div>
  );
}
