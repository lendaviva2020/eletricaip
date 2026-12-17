import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { chargeAiCredits, INSUFFICIENT_CREDITS_MESSAGE } from "@/lib/ai/ai-credits";

afterEach(() => vi.restoreAllMocks());

type RpcResult = { data: unknown; error: { code?: string; message: string } | null };

function client(result: RpcResult) {
  const calls: Array<{ fn: string; args: unknown }> = [];
  const fake = {
    rpc: (fn: string, args: unknown) => {
      calls.push({ fn, args });
      return Promise.resolve(result);
    },
  };
  return { db: fake as unknown as Pick<SupabaseClient<Database>, "rpc">, calls };
}

describe("chargeAiCredits — débito antes da chamada", () => {
  it("debita pela RPC consume_ai_credits com a operação", async () => {
    const { db, calls } = client({
      data: { ok: true, remaining: 41, unlimited: false },
      error: null,
    });
    await expect(chargeAiCredits(db, "assistant_message")).resolves.toEqual({
      ok: true,
      remaining: 41,
      unlimited: false,
    });
    expect(calls).toEqual([
      { fn: "consume_ai_credits", args: { p_operation: "assistant_message" } },
    ]);
  });

  it("saldo insuficiente vira mensagem clara, sem detalhe do banco", async () => {
    const { db } = client({
      data: null,
      error: { code: "P0001", message: "insufficient_credits: needed 1, available 0" },
    });
    await expect(chargeAiCredits(db, "assistant_message")).resolves.toEqual({
      ok: false,
      code: "INSUFFICIENT_CREDITS",
      message: INSUFFICIENT_CREDITS_MESSAGE,
    });
  });

  it("operação não cadastrada ou falha do banco: recusa (fail-closed)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { db } = client({
      data: null,
      error: { code: "P0001", message: "unknown_operation: assistant_message" },
    });
    const r = await chargeAiCredits(db, "assistant_message");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("CREDIT_ERROR");
      expect(r.message).not.toContain("unknown_operation");
    }
  });
});

describe("guarda: chat e assistente cobram crédito, não tokens", () => {
  const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");

  it.each(["lib/ai-chat.functions.ts", "lib/ai/editor-assistant.functions.ts"])(
    "%s debita assistant_message e não soma tokens ao contador de créditos",
    (file) => {
      const src = read(file);
      expect(src).toContain('chargeAiCredits(supabase, "assistant_message")');
      expect(src).not.toContain("increment_ai_tokens_for_user");
    },
  );

  it("a migration cadastra o custo de assistant_message", () => {
    const sql = read("../supabase/migrations/20261217100000_ai_credit_cost_assistant_message.sql");
    expect(sql).toMatch(/'assistant_message',\s*1/);
  });
});
