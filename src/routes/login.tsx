import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CircleNotch, Eye, EyeSlash } from "@phosphor-icons/react";
import { BrandBolt } from "@/components/brand-bolt";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { isSafeRedirect } from "@/lib/safe-redirect";
import { checkAuthRateLimit } from "@/lib/auth-rate-limit.functions";
import { useAuthCaptcha } from "@/components/auth/turnstile-captcha";

export const DEFAULT_REDIRECT = "/dashboard";

export const Route = createFileRoute("/login")({
  validateSearch: (s: Record<string, unknown>) => ({
    redirect: isSafeRedirect(s.redirect) ? s.redirect : DEFAULT_REDIRECT,
  }),
  head: () => ({ meta: [{ title: "Entrar - EletricAI" }] }),
  component: LoginPage,
});

function LoginPage() {
  const { user } = useAuth();
  const router = useRouter();
  const { redirect } = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const captcha = useAuthCaptcha();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!user) return;
    (async () => {
      const { useCurrentProject } = await import("@/lib/current-project");
      const currentProject = useCurrentProject.getState();
      currentProject.hydrateFromStorage();

      if (
        !currentProject.project &&
        redirect !== "/onboarding" &&
        !redirect.startsWith("/invite/")
      ) {
        router.navigate({ to: "/onboarding", replace: true });
        return;
      }

      // Destinos com query string (ex.: consentimento OAuth do MCP) precisam
      // de navegação completa para preservar os parâmetros.
      if (redirect.includes("?")) {
        window.location.replace(redirect);
        return;
      }
      router.navigate({ to: redirect as never, replace: true });
    })();
  }, [redirect, router, user]);

  const handleEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    const captchaCheck = captcha.gate();
    if (captchaCheck.required && captchaCheck.token === null) {
      setLoading(false);
      setError(captchaCheck.message);
      return;
    }
    const captchaToken = captchaCheck.required ? captchaCheck.token : undefined;
    const rl = await checkAuthRateLimit({ data: { action: "login" } }).catch(() => null);
    if (rl && !rl.allowed) {
      setLoading(false);
      setError(`Muitas tentativas. Tente novamente em ${rl.retryAfterSeconds}s.`);
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken },
    });
    captcha.reset();
    setLoading(false);
    if (error) setError(error.message);
  };

  const handleGoogle = async () => {
    setError("");
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("redirect", redirect || DEFAULT_REDIRECT);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback.toString() },
    });
    if (error) setError(error.message);
  };

  return (
    <AuthShell title="Entrar no EletricAI" subtitle="Acesso ao ambiente de engenharia industrial.">
      <button
        type="button"
        onClick={handleGoogle}
        className="h-9 w-full rounded-md border border-border bg-background hover:bg-accent transition-colors flex items-center justify-center gap-2 text-[13px] font-medium"
      >
        <GoogleIcon /> Continuar com Google
      </button>
      {import.meta.env.DEV && (
        // Só existe no servidor de desenvolvimento: o build de produção fixa
        // import.meta.env.DEV = false e elimina este botão e o bypass de sessão.
        <button
          type="button"
          data-testid="demo-login"
          onClick={() => {
            try {
              localStorage.setItem("eletricai.dev-auth-bypass", "true");
            } catch {
              // storage bloqueado: o bypass também aceita ?devAuth=1
            }
            window.location.assign(
              "/workspace?projectId=00000000-0000-4000-8000-0000000000cc&devAuth=1",
            );
          }}
          className="mt-2 h-9 w-full rounded-md border border-dashed border-amber-500/60 bg-amber-500/10 text-[13px] font-medium text-amber-600 hover:bg-amber-500/20 dark:text-amber-300"
        >
          Entrar em modo demonstração (somente desenvolvimento)
        </button>
      )}
      <Divider />
      <form onSubmit={handleEmail} className="space-y-3">
        <Input label="Email" type="email" value={email} onChange={setEmail} required />
        <Input label="Senha" type="password" value={password} onChange={setPassword} required />
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {captcha.widget}
        <button
          disabled={loading}
          type="submit"
          className="h-9 w-full rounded-md bg-primary hover:bg-primary/90 text-[13px] font-medium text-primary-foreground inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
        >
          {loading && <CircleNotch className="h-4 w-4 animate-spin" />} Entrar
        </button>
      </form>
      <div className="mt-4 text-center">
        <Link to="/forgot-password" className="text-xs text-muted-foreground hover:text-primary">
          Esqueci minha senha
        </Link>
      </div>
      <p className="text-xs text-center text-muted-foreground mt-5">
        Não tem conta?{" "}
        <Link to="/signup" className="text-primary font-medium hover:underline">
          Criar conta
        </Link>
      </p>
    </AuthShell>
  );
}

export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-md border border-border bg-card p-6">
        <Link to="/" className="inline-flex items-center gap-2 mb-6">
          <div className="h-7 w-7 rounded-sm bg-primary flex items-center justify-center">
            <BrandBolt className="h-3.5 w-3.5 text-primary-foreground" />
          </div>
          <div>
            <div className="text-sm font-semibold leading-none text-foreground">EletricAI</div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground mt-0.5">
              Industrial OS
            </div>
          </div>
        </Link>
        <h1 className="text-lg font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="text-xs text-muted-foreground mt-1 mb-5">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

export function Input({
  label,
  type,
  value,
  onChange,
  required,
}: {
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  const [show, setShow] = useState(false);
  const isPassword = type === "password";
  const inputType = isPassword ? (show ? "text" : "password") : type;
  return (
    <label className="block">
      <span className="text-xs font-medium text-foreground">{label}</span>
      <div className="relative mt-1">
        <input
          type={inputType}
          aria-label={label}
          title={label}
          value={value}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          className={`h-8 [@media(pointer:coarse)]:h-10 w-full rounded-md bg-transparent border border-input px-2.5 ${isPassword ? "pr-9" : ""} text-[13px] outline-none focus:ring-2 focus:ring-ring`}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? "Ocultar senha" : "Mostrar senha"}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 w-6 grid place-items-center rounded-sm text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          >
            {show ? <EyeSlash className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
    </label>
  );
}

export function Divider() {
  return (
    <div className="my-5 flex items-center gap-3">
      <div className="flex-1 h-px bg-border" />
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground">ou</span>
      <div className="flex-1 h-px bg-border" />
    </div>
  );
}

export function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}
