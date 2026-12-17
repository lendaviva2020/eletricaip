import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import {
  TURNSTILE_SCRIPT_URL,
  captchaGate,
  captchaSiteKey,
  isUsableCaptchaToken,
  type CaptchaGate,
} from "@/lib/security/captcha";

interface TurnstileRenderOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
  theme?: "auto" | "light" | "dark";
  language?: string;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

/** Carrega o script do Turnstile uma única vez por aba. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error("Turnstile carregou sem a API esperada"));
    };
    script.onerror = () => reject(new Error("Falha ao carregar o Turnstile"));
    document.head.appendChild(script);
  }).catch((err: unknown) => {
    // Permite nova tentativa numa próxima montagem (rede instável).
    scriptPromise = null;
    throw err;
  });
  return scriptPromise;
}

export interface TurnstileCaptchaHandle {
  /** Tokens são de uso único: chame após cada tentativa de envio. */
  reset: () => void;
}

interface TurnstileCaptchaProps {
  siteKey: string;
  onToken: (token: string | null) => void;
}

/**
 * Widget do Cloudflare Turnstile. Entrega o token por `onToken` e `null`
 * quando expira ou falha. Só é montado quando há chave pública configurada.
 */
export const TurnstileCaptcha = forwardRef<TurnstileCaptchaHandle, TurnstileCaptchaProps>(
  function TurnstileCaptcha({ siteKey, onToken }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const widgetIdRef = useRef<string | null>(null);
    const onTokenRef = useRef(onToken);
    onTokenRef.current = onToken;
    const [loadError, setLoadError] = useState(false);

    useImperativeHandle(ref, () => ({
      reset: () => {
        onTokenRef.current(null);
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.reset(widgetIdRef.current);
        }
      },
    }));

    useEffect(() => {
      let cancelled = false;
      loadTurnstile()
        .then((api) => {
          if (cancelled || !containerRef.current) return;
          widgetIdRef.current = api.render(containerRef.current, {
            sitekey: siteKey,
            theme: "auto",
            language: "pt-br",
            callback: (token) => onTokenRef.current(isUsableCaptchaToken(token) ? token : null),
            "expired-callback": () => onTokenRef.current(null),
            "error-callback": () => onTokenRef.current(null),
          });
        })
        .catch(() => {
          if (!cancelled) setLoadError(true);
        });
      return () => {
        cancelled = true;
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.remove(widgetIdRef.current);
        }
        widgetIdRef.current = null;
      };
    }, [siteKey]);

    return (
      <div className="flex min-h-[65px] flex-col items-center justify-center">
        <div ref={containerRef} />
        {loadError && (
          <p role="alert" className="text-[12px] text-destructive">
            Não foi possível carregar a verificação de segurança. Recarregue a página.
          </p>
        )}
      </div>
    );
  },
);

/**
 * Estado do CAPTCHA de um formulário de autenticação: widget, verificação
 * antes do envio e reinício após cada tentativa (token é de uso único).
 */
export function useAuthCaptcha() {
  const [siteKey] = useState(() => captchaSiteKey());
  const [token, setToken] = useState<string | null>(null);
  const widgetRef = useRef<TurnstileCaptchaHandle | null>(null);

  const widget = siteKey ? (
    <TurnstileCaptcha ref={widgetRef} siteKey={siteKey} onToken={setToken} />
  ) : null;

  return {
    widget,
    /** Token pronto para `options.captchaToken`, ou a mensagem de bloqueio. */
    gate: (): CaptchaGate => captchaGate(siteKey, token),
    reset: () => widgetRef.current?.reset(),
  };
}
