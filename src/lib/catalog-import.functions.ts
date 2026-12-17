// Pipeline de importação de catálogo real (CSV/XLSX parseado no client).
// NENHUM dado é gerado, inferido ou completado por IA aqui: apenas o que vem
// explicitamente no arquivo importado é persistido. Embedding fica null
// (passo separado, fora deste escopo).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireActiveSession } from "@/integrations/supabase/auth-middleware";
import { toSafeExternalHref } from "@/lib/security/url-safety";
import type { Json, TablesInsert } from "@/integrations/supabase/types";
import { dbError } from "@/lib/security/db-error";

const numeric = z
  .union([z.number(), z.string()])
  .optional()
  .nullable()
  .transform((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const s = v.trim();
    if (!s) return null;
    const n = Number(s.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  });

const text = z
  .union([z.string(), z.number()])
  .optional()
  .nullable()
  .transform((v) => {
    if (v === undefined || v === null) return null;
    const s = String(v).trim();
    return s ? s : null;
  });

const required = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => v.length > 0, "obrigatório");

export const CatalogRowSchema = z.object({
  manufacturer: required,
  partNumber: required,
  commercialName: text,
  description: text,
  category: text,
  ratedCurrentA: numeric,
  ratedVoltageV: numeric,
  listPriceBRL: numeric,
  etimClass: text,
  datasheetUrl: text,
  certifications: z
    .union([z.array(z.string()), z.string()])
    .optional()
    .nullable()
    .transform((v) => {
      if (!v) return null;
      const arr = Array.isArray(v) ? v : v.split(/[;,|]/);
      const clean = arr.map((s) => String(s).trim()).filter(Boolean);
      return clean.length ? clean : null;
    }),
  specs: z.record(z.string(), z.unknown()).optional().nullable(),
});

export type CatalogRow = z.input<typeof CatalogRowSchema>;

const InputSchema = z.object({
  rows: z.array(z.unknown()).min(1).max(2000),
});

export interface ImportReport {
  inserted: number;
  updated: number;
  skipped: number;
  errors: { row: number; reason: string }[];
}

const DEFAULT_CATEGORY = "Não classificado";

export const importCatalogBatch = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .inputValidator((data: unknown) => InputSchema.parse(data))
  .handler(async ({ data, context }): Promise<ImportReport> => {
    const { supabase, userId } = context;
    // Catálogo é global: requer papel explícito de administrador da plataforma.
    const { data: isPlatformAdmin, error: adminErr } = await supabase.rpc("is_platform_admin");
    if (adminErr || !isPlatformAdmin) {
      throw new Response(
        "Forbidden: apenas administradores da plataforma podem importar itens no catálogo global.",
        { status: 403 },
      );
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin;

    const report: ImportReport = { inserted: 0, updated: 0, skipped: 0, errors: [] };
    const manufacturerCache = new Map<string, string>();
    const categoryCache = new Map<string, string>();

    async function getOrCreateManufacturer(name: string): Promise<string> {
      const key = name.toLowerCase();
      const cached = manufacturerCache.get(key);
      if (cached) return cached;
      const { data: found, error: findErr } = await db
        .from("catalog_manufacturers")
        .select("id, name")
        .ilike("name", name)
        .limit(1);
      if (findErr) throw dbError("importCatalogBatch", findErr);
      if (found?.[0]?.id) {
        manufacturerCache.set(key, found[0].id);
        return found[0].id;
      }
      const { data: created, error: insErr } = await db
        .from("catalog_manufacturers")
        .insert({ name })
        .select("id")
        .single();
      if (insErr) throw dbError("importCatalogBatch", insErr);
      manufacturerCache.set(key, created.id);
      return created.id;
    }

    async function getOrCreateCategory(name: string): Promise<string> {
      const key = name.toLowerCase();
      const cached = categoryCache.get(key);
      if (cached) return cached;
      const { data: found, error: findErr } = await db
        .from("catalog_component_categories")
        .select("id, name")
        .ilike("name", name)
        .limit(1);
      if (findErr) throw dbError("importCatalogBatch", findErr);
      if (found?.[0]?.id) {
        categoryCache.set(key, found[0].id);
        return found[0].id;
      }
      const { data: created, error: insErr } = await db
        .from("catalog_component_categories")
        .insert({ name })
        .select("id")
        .single();
      if (insErr) throw dbError("importCatalogBatch", insErr);
      categoryCache.set(key, created.id);
      return created.id;
    }

    for (let i = 0; i < data.rows.length; i++) {
      const rowNumber = i + 1;
      const parsed = CatalogRowSchema.safeParse(data.rows[i]);
      if (!parsed.success) {
        const reason = parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "row"}: ${issue.message}`)
          .join("; ");
        report.errors.push({ row: rowNumber, reason });
        report.skipped++;
        continue;
      }
      const row = parsed.data;

      try {
        const manufacturerId = await getOrCreateManufacturer(row.manufacturer);
        const categoryId = await getOrCreateCategory(row.category ?? DEFAULT_CATEGORY);

        const payload: TablesInsert<"catalog_components"> = {
          manufacturer_id: manufacturerId,
          category_id: categoryId,
          part_number: row.partNumber,
          commercial_name: row.commercialName,
          description: row.description,
          rated_current_a: row.ratedCurrentA,
          rated_voltage_v: row.ratedVoltageV,
          list_price_brl: row.listPriceBRL,
          etim_class: row.etimClass,
          // RISK-012: só http(s) sem credenciais; `javascript:` etc. é descartado na importação.
          datasheet_url: toSafeExternalHref(row.datasheetUrl),
          certifications: row.certifications,
          specs: (row.specs ?? {}) as Json,
          embedding: null,
        };

        const { data: existing, error: existErr } = await db
          .from("catalog_components")
          .select("id")
          .eq("manufacturer_id", manufacturerId)
          .eq("part_number", row.partNumber)
          .maybeSingle();
        if (existErr) throw dbError("importCatalogBatch", existErr);

        if (existing?.id) {
          const { error } = await db
            .from("catalog_components")
            .update(payload)
            .eq("id", existing.id);
          if (error) throw dbError("importCatalogBatch", error);
          report.updated++;
        } else {
          const { error } = await db.from("catalog_components").insert(payload);
          if (error) throw dbError("importCatalogBatch", error);
          report.inserted++;
        }
      } catch (err) {
        report.errors.push({
          row: rowNumber,
          reason: err instanceof Error ? err.message : "erro desconhecido",
        });
        report.skipped++;
      }
    }

    console.info(
      `[catalog-import] user=${userId} inserted=${report.inserted} updated=${report.updated} skipped=${report.skipped}`,
    );
    return report;
  });

export const canImportCatalog = createServerFn({ method: "POST" })
  .middleware([requireActiveSession])
  .handler(async ({ context }) => {
    const { supabase } = context;
    const { data: isPlatformAdmin } = await supabase.rpc("is_platform_admin");
    return {
      allowed: Boolean(isPlatformAdmin),
      role: isPlatformAdmin ? "platform_admin" : "denied",
    };
  });
