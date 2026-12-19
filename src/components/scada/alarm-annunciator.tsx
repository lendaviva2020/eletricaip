// Alarme sonoro do supervisório (ISA-18.2): toca ao chegar alarme NOVO crítico
// ou alto não reconhecido. Respeita "Sons de alarme" e o volume das
// Configurações e o botão de silenciar do cabeçalho.
import { useEffect, useRef } from "react";
import { useScadaStore } from "@/lib/scada/scada-store";
import {
  alarmsToAnnounce,
  occurrenceKey,
  shouldSound,
  volumeToGain,
} from "@/lib/scada/supervisory-settings";

type AudioCtor = typeof AudioContext;

function audioContextCtor(): AudioCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & { webkitAudioContext?: AudioCtor };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

let sharedCtx: AudioContext | null = null;

/** Dois bipes curtos. Devolve false se o navegador não tem áudio. */
export function playAlarmTone(volumePct: number): boolean {
  const Ctor = audioContextCtor();
  if (!Ctor) return false;
  try {
    sharedCtx = sharedCtx ?? new Ctor();
    const ctx = sharedCtx;
    if (ctx.state === "suspended") void ctx.resume();
    const gainValue = volumeToGain(volumePct);
    for (let i = 0; i < 2; i += 1) {
      const start = ctx.currentTime + i * 0.35;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(gainValue, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    }
    return true;
  } catch {
    return false;
  }
}

export function AlarmAnnunciator(): null {
  const alarms = useScadaStore((s) => s.alarms);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    // Primeira leitura: o que já estava na tela não toca.
    if (seen.current === null) {
      seen.current = new Set(alarms.filter(Boolean).map(occurrenceKey));
      return;
    }
    const fresh = alarmsToAnnounce(seen.current, alarms);
    for (const a of alarms) if (a) seen.current.add(occurrenceKey(a));
    if (fresh.length === 0) return;
    const { settings, audioAlertMuted } = useScadaStore.getState();
    if (shouldSound(settings.audioAlarmsEnabled, settings.audioVolume, audioAlertMuted)) {
      playAlarmTone(settings.audioVolume);
    }
  }, [alarms]);

  return null;
}
