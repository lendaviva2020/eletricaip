import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { CircleNotch } from "@phosphor-icons/react";
import { supabase } from "@/integrations/supabase/client";
import { AuthShell, Input } from "./login";
import { checkAuthRateLimit } from "@/lib/auth-rate-limit.functions";
import { useAuthCaptcha } from "@/components/auth/turnstile-captcha";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: "Recuperar senha - EletricAI" }] }),
  component: ForgotPage,
});

function ForgotPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const captcha = useAuthCaptcha();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    const captchaCheck = captcha.gate();
    if (captchaCheck.required && captchaCheck.token === null) {
      setLoading(false);
      setError(captchaCheck.message);
      return;
    }
    const captchaToken = captchaCheck.required ? captchaCheck.token : undefined;
    const rl = await checkAuthRateLimit({ data: { action: "forgot-password" } }).catch(() => null);
    if (rl && !rl.allowed) {
      setLoading(false);
      setError(`Muitas tentativas. Tente novamente em ${rl.retryAfterSeconds}s.`);
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
      captchaToken,
    });
    captcha.reset();
    setLoading(false);
    if (error) return setError(error.message);
    setSent(true);
  };

  return (
    <AuthShell title="Recuperar senha" subtitle="Enviaremos um link para redefinir sua senha.">
      {sent ? (
        <div
          role="status"
          className="rounded-md border border-success/40 bg-success/10 p-4 text-sm"
        >
          Enviamos um email para <span className="font-mono">{email}</span>. Verifique sua caixa de
          entrada.
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Input label="Email" type="email" value={email} onChange={setEmail} required />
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
            {loading && <CircleNotch className="h-4 w-4 animate-spin" />} Enviar link
          </button>
        </form>
      )}
      <p className="text-xs text-center text-muted-foreground mt-6">
        <Link
          to="/login"
          search={{ redirect: "/dashboard" }}
          className="text-primary hover:underline"
        >
          Voltar ao login
        </Link>
      </p>
    </AuthShell>
  );
}
