/**
 * Documentos e manuais da organização (tabelas `knowledge_documents` e
 * `knowledge_chunks`, já existentes no banco).
 *
 * Toda leitura/escrita usa o cliente Supabase do usuário (RLS isola o tenant);
 * o servidor repete a checagem de papel para devolver 403 claro antes de tocar
 * no banco. Escrita restrita a admin/engineer (igual às policies RLS); leitura para membros.
 * Os trechos são gerados no servidor a partir do texto normalizado
 * (`lib/documents/chunking`); quando o provedor de embeddings está configurado,
 * os vetores Gemini (768 dimensões) são gravados em `knowledge_chunks.embedding`
 * e falhas do provedor degradam para busca apenas literal.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth, type AuthContext } from "@/integrations/supabase/auth-middleware";
import {
  DOCUMENT_MAX_CHARS,
  normalizeDocumentText,
  splitIntoChunks,
} from "@/lib/documents/chunking";
import {
  EMBEDDING_DIMENSIONS,
  mergeSearchResults,
  rankEmbeddings,
  SEMANTIC_CANDIDATE_LIMIT,
  SEMANTIC_QUERY_TIMEOUT_MS,
  serializeEmbedding,
  type SearchResult,
  type SemanticSearchStatus,
} from "@/lib/documents/embedding";
import {
  embedDocumentChunks,
  embedTexts,
  getEmbeddingModel,
  isEmbeddingConfigured,
  type DocumentEmbeddingStatus,
} from "@/lib/documents/embeddings.server";

// Mesmo conjunto das policies RLS de escrita em knowledge_* (admin/engineer).
const MANAGE_ROLES = new Set(["admin", "engineer"]);

interface DocumentsAccess {
  db: AuthContext["supabase"];
  tenantId: string;
  canManage: boolean;
}

async function resolveAccess(ctx: AuthContext): Promise<DocumentsAccess> {
  const db = ctx.supabase;
  const { data: profile, error: pErr } = await db
    .from("profiles")
    .select("tenant_id")
    .eq("id", ctx.userId)
    .maybeSingle();
  if (pErr) throw new Response("Falha ao identificar a organização.", { status: 500 });
  const tenantId = profile?.tenant_id;
  if (!tenantId) throw new Response("Forbidden: nenhuma organização ativa.", { status: 403 });

  const { data: membership, error: mErr } = await db
    .from("tenant_memberships")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", ctx.userId)
    .maybeSingle();
  if (mErr) throw new Response("Falha ao verificar o papel na organização.", { status: 500 });
  const role = membership?.role;
  if (!role) throw new Response("Forbidden: sem vínculo com a organização.", { status: 403 });
  return { db, tenantId, canManage: MANAGE_ROLES.has(role) };
}

function requireManage(access: DocumentsAccess): void {
  if (!access.canManage) {
    throw new Response("Forbidden: apenas admin ou engineer alteram documentos.", {
      status: 403,
    });
  }
}

function documentTitle(metadata: unknown, fallback: string): string {
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const raw = (metadata as Record<string, unknown>).title;
    if (typeof raw === "string" && raw.trim()) return raw.trim().slice(0, 160);
  }
  return fallback;
}

function chunkIndex(metadata: unknown): number | null {
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const raw = (metadata as Record<string, unknown>).index;
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  }
  return null;
}

function embeddedChunkCountOf(
  metadata: unknown,
  semanticAvailable: boolean,
  currentModel: string,
): number {
  if (!semanticAvailable) return 0;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return 0;
  const meta = metadata as Record<string, unknown>;
  if (meta.embeddingModel !== currentModel) return 0;
  const raw = meta.embeddedChunkCount;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return 0;
  return Math.floor(raw);
}

function sanitizeSearch(s: string): string {
  return s
    .trim()
    .replace(/[,().\\*"'%_]/g, "")
    .slice(0, 120);
}

interface DocumentSummary {
  title: string;
  sourceId: string | null;
  createdAt: string;
}

async function fetchDocumentMap(
  db: AuthContext["supabase"],
  tenantId: string,
  ids: string[],
): Promise<{ docs: Map<string, DocumentSummary>; errorMessage: string | null }> {
  const docs = new Map<string, DocumentSummary>();
  if (ids.length === 0) return { docs, errorMessage: null };
  const { data, error } = await db
    .from("knowledge_documents")
    .select("id, tenant_id, source_id, metadata, created_at")
    .in("id", ids)
    .eq("tenant_id", tenantId);
  if (error) return { docs, errorMessage: error.message };
  for (const d of data ?? []) {
    docs.set(d.id, {
      title: documentTitle(d.metadata, d.source_id || "Documento"),
      sourceId: d.source_id,
      createdAt: d.created_at,
    });
  }
  return { docs, errorMessage: null };
}

export const listKnowledgeDocuments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await resolveAccess(context as unknown as AuthContext);
    const { data: docs, error } = await access.db
      .from("knowledge_documents")
      .select("id, source_type, source_id, metadata, created_at")
      .eq("tenant_id", access.tenantId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Response(error.message, { status: 500 });

    const ids = (docs ?? []).map((d) => d.id);
    const counts = new Map<string, number>();
    if (ids.length > 0) {
      const { data: chunks, error: cErr } = await access.db
        .from("knowledge_chunks")
        .select("document_id")
        .in("document_id", ids);
      if (cErr) throw new Response(cErr.message, { status: 500 });
      for (const c of chunks ?? []) {
        counts.set(c.document_id, (counts.get(c.document_id) ?? 0) + 1);
      }
    }

    const semanticAvailable = isEmbeddingConfigured();
    const currentModel = getEmbeddingModel();

    return {
      canManage: access.canManage,
      semanticAvailable,
      documents: (docs ?? []).map((d) => ({
        id: d.id,
        title: documentTitle(d.metadata, d.source_id || "Documento"),
        sourceType: d.source_type,
        sourceId: d.source_id,
        createdAt: d.created_at,
        chunkCount: counts.get(d.id) ?? 0,
        embeddedChunkCount: embeddedChunkCountOf(d.metadata, semanticAvailable, currentModel),
      })),
    };
  });

export const createKnowledgeDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        title: z.string().trim().min(1).max(160),
        content: z.string().min(1).max(DOCUMENT_MAX_CHARS),
        fileName: z.string().trim().max(200).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await resolveAccess(context as unknown as AuthContext);
    requireManage(access);

    const normalized = normalizeDocumentText(data.content);
    const chunks = splitIntoChunks(normalized);
    if (chunks.length === 0) {
      throw new Response("Documento vazio.", { status: 400 });
    }

    const model = getEmbeddingModel();
    let vectors: Array<number[] | null> = chunks.map(() => null);
    let embeddedChunks = 0;
    let embeddingStatus: DocumentEmbeddingStatus = "skipped_no_key";
    if (isEmbeddingConfigured()) {
      const embedded = await embedDocumentChunks(chunks.map((c) => c.text));
      vectors = chunks.map((_, index) => embedded.vectors[index] ?? null);
      embeddedChunks = embedded.embeddedCount;
      embeddingStatus = embedded.status;
    }

    const fileName = data.fileName?.trim() || null;
    const { data: doc, error } = await access.db
      .from("knowledge_documents")
      .insert({
        tenant_id: access.tenantId,
        content: normalized,
        source_type: fileName ? "upload" : "manual",
        source_id: fileName,
        metadata: {
          title: data.title,
          chunkCount: chunks.length,
          embeddedChunkCount: embeddedChunks,
          ...(embeddedChunks > 0 ? { embeddingModel: model } : {}),
        },
      })
      .select("id")
      .single();
    if (error || !doc) {
      throw new Response(error?.message ?? "Falha ao salvar documento.", { status: 500 });
    }

    const { error: chunkErr } = await access.db.from("knowledge_chunks").insert(
      chunks.map((c) => {
        const vector = vectors[c.index] ?? null;
        return {
          document_id: doc.id,
          chunk_text: c.text,
          embedding: vector ? serializeEmbedding(vector) : null,
          metadata: {
            index: c.index,
            title: data.title,
            ...(vector ? { embeddingModel: model, embeddingDim: EMBEDDING_DIMENSIONS } : {}),
          },
        };
      }),
    );
    if (chunkErr) {
      // Desfaz o documento para não deixar registro sem trechos pesquisáveis.
      await access.db
        .from("knowledge_documents")
        .delete()
        .eq("id", doc.id)
        .eq("tenant_id", access.tenantId);
      throw new Response(chunkErr.message, { status: 500 });
    }

    return {
      id: doc.id,
      chunks: chunks.length,
      embeddedChunks,
      embeddingStatus,
    };
  });

export const deleteKnowledgeDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const access = await resolveAccess(context as unknown as AuthContext);
    requireManage(access);

    const { data: doc, error: docErr } = await access.db
      .from("knowledge_documents")
      .select("id")
      .eq("id", data.id)
      .eq("tenant_id", access.tenantId)
      .maybeSingle();
    if (docErr) throw new Response(docErr.message, { status: 500 });
    if (!doc) throw new Response("Documento não encontrado.", { status: 404 });

    // Trechos primeiro; se falharem, o documento permanece íntegro.
    const { error: chunkErr } = await access.db
      .from("knowledge_chunks")
      .delete()
      .eq("document_id", data.id);
    if (chunkErr) throw new Response(chunkErr.message, { status: 500 });

    const { error: delErr } = await access.db
      .from("knowledge_documents")
      .delete()
      .eq("id", data.id)
      .eq("tenant_id", access.tenantId);
    if (delErr) throw new Response(delErr.message, { status: 500 });

    return { deleted: true };
  });

export const searchKnowledgeDocuments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        query: z.string().trim().min(1).max(120),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await resolveAccess(context as unknown as AuthContext);
    const term = sanitizeSearch(data.query);
    if (!term) return { results: [] as SearchResult[], semanticStatus: "skipped" as SemanticSearchStatus };

    const { data: chunks, error } = await access.db
      .from("knowledge_chunks")
      .select("id, document_id, chunk_text, metadata")
      .ilike("chunk_text", `%${term}%`)
      .limit(data.limit);
    if (error) throw new Response(error.message, { status: 500 });

    const docIds = Array.from(new Set((chunks ?? []).map((c) => c.document_id)));
    const lexicalDocs = await fetchDocumentMap(access.db, access.tenantId, docIds);
    if (lexicalDocs.errorMessage) {
      throw new Response(lexicalDocs.errorMessage, { status: 500 });
    }
    const docsById = lexicalDocs.docs;

    const lexical: SearchResult[] = (chunks ?? []).flatMap((c) => {
      const doc = docsById.get(c.document_id);
      if (!doc) return [];
      return [
        {
          chunkId: c.id,
          documentId: c.document_id,
          title: doc.title,
          chunkText: c.chunk_text,
          chunkIndex: chunkIndex(c.metadata),
          createdAt: doc.createdAt,
          matchType: "lexical" as const,
        },
      ];
    });

    let semanticResults: SearchResult[] = [];
    let semanticStatus: SemanticSearchStatus;

    if (!isEmbeddingConfigured()) {
      semanticStatus = "unavailable";
    } else {
      const model = getEmbeddingModel();
      let queryVector: number[] | null = null;
      try {
        const vectors = await embedTexts([term], {
          taskType: "RETRIEVAL_QUERY",
          timeoutMs: SEMANTIC_QUERY_TIMEOUT_MS,
        });
        queryVector = vectors[0] ?? null;
      } catch {
        queryVector = null;
      }

      if (!queryVector) {
        semanticStatus = "failed";
      } else {
        const { data: candidates, error: candErr } = await access.db
          .from("knowledge_chunks")
          .select("id, document_id, chunk_text, metadata, embedding")
          .not("embedding", "is", null)
          .contains("metadata", { embeddingModel: model })
          .order("created_at", { ascending: false })
          .limit(SEMANTIC_CANDIDATE_LIMIT);

        if (candErr) {
          semanticStatus = "failed";
        } else if (!candidates || candidates.length === 0) {
          semanticStatus = "no_candidates";
        } else {
          const ranked = rankEmbeddings(
            queryVector,
            candidates.map((c) => ({
              chunkId: c.id,
              documentId: c.document_id,
              chunkText: c.chunk_text,
              metadata: c.metadata,
              embedding: c.embedding,
            })),
            { currentModel: model, limit: data.limit },
          );

          if (ranked.length === 0) {
            semanticStatus = "applied";
          } else {
            const rankedDocIds = Array.from(new Set(ranked.map((r) => r.documentId)));
            const semanticDocs = await fetchDocumentMap(
              access.db,
              access.tenantId,
              rankedDocIds,
            );
            if (semanticDocs.errorMessage) {
              semanticStatus = "failed";
            } else {
              semanticResults = ranked.flatMap((r) => {
                const doc = semanticDocs.docs.get(r.documentId);
                if (!doc) return [];
                return [
                  {
                    chunkId: r.chunkId,
                    documentId: r.documentId,
                    title: doc.title,
                    chunkText: r.chunkText,
                    chunkIndex: chunkIndex(r.metadata),
                    createdAt: doc.createdAt,
                    matchType: "semantic" as const,
                    score: r.score,
                  },
                ];
              });
              semanticStatus = "applied";
            }
          }
        }
      }
    }

    return {
      results: mergeSearchResults(lexical, semanticResults, data.limit),
      semanticStatus,
    };
  });
