import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  BookOpenText,
  CircleNotch,
  FileText,
  MagnifyingGlass,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DOCUMENT_MAX_CHARS,
  DOCUMENT_MAX_UPLOAD_BYTES,
  documentTitleFromFileName,
} from "@/lib/documents/chunking";
import {
  PDF_MAX_UPLOAD_BYTES,
  PdfExtractError,
  extractPdfText,
  isPdfFile,
  type PdfExtractErrorCode,
} from "@/lib/documents/pdf-extract";
import {
  createKnowledgeDocument,
  deleteKnowledgeDocument,
  listKnowledgeDocuments,
  searchKnowledgeDocuments,
} from "@/lib/documents.functions";
import { useI18n } from "@/lib/i18n";

const PDF_ERROR_KEYS: Record<PdfExtractErrorCode, string> = {
  PDF_TOO_MANY_PAGES: "documents.formPdfTooManyPages",
  PDF_TIMEOUT: "documents.formPdfTimeout",
  PDF_INVALID: "documents.formPdfInvalid",
  PDF_EMPTY_TEXT: "documents.formPdfEmpty",
  PDF_TOO_LONG: "documents.formPdfTooLong",
};

export const Route = createFileRoute("/documents")({
  head: () => ({
    meta: [
      { title: "Documentos e manuais - EletricAI" },
      { name: "description", content: "Base de conhecimento da organizacao." },
    ],
  }),
  component: DocumentsPage,
});

function DocumentsPage() {
  const { t, formatDate } = useI18n();
  const qc = useQueryClient();
  const listFn = useServerFn(listKnowledgeDocuments);
  const createFn = useServerFn(createKnowledgeDocument);
  const deleteFn = useServerFn(deleteKnowledgeDocument);
  const searchFn = useServerFn(searchKnowledgeDocuments);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const extractingRef = useRef(false);

  const listQuery = useQuery({
    queryKey: ["knowledge-documents"],
    queryFn: () => listFn({}),
  });

  const trimmedSearch = search.trim();
  const searchEnabled = trimmedSearch.length >= 2;
  useEffect(() => {
    if (trimmedSearch.length < 2) {
      setDebouncedSearch("");
      return;
    }
    const timer = setTimeout(() => setDebouncedSearch(trimmedSearch), 350);
    return () => clearTimeout(timer);
  }, [trimmedSearch]);

  const debouncedEnabled = debouncedSearch.length >= 2;
  const searchPending = searchEnabled && (!debouncedEnabled || trimmedSearch !== debouncedSearch);
  const searchQuery = useQuery({
    queryKey: ["knowledge-documents", "search", debouncedSearch],
    queryFn: () => searchFn({ data: { query: debouncedSearch, limit: 20 } }),
    enabled: debouncedEnabled,
  });

  const createMut = useMutation({
    mutationFn: (payload: { title: string; content: string; fileName?: string }) =>
      createFn({ data: payload }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["knowledge-documents"] });
      toast.success(t("documents.saved", { chunks: res.chunks }));
      setTitle("");
      setContent("");
      setFileName(undefined);
      setFormError("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    onError: (err: any) => {
      const message =
        typeof err === "string" ? err : err instanceof Error ? err.message : t("common.error");
      setFormError(message);
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["knowledge-documents"] });
      toast.success(t("documents.deleted"));
      setPendingDelete(null);
    },
    onError: (err: any) => {
      toast.error(err instanceof Error ? err.message : t("common.error"));
      setPendingDelete(null);
    },
  });

  const onFile = async (file: File | undefined) => {
    if (extractingRef.current) {
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFormError("");
    if (!file) return;
    if (isPdfFile(file)) {
      if (file.size > PDF_MAX_UPLOAD_BYTES) {
        setFormError(t("documents.formPdfTooLarge"));
        return;
      }
      extractingRef.current = true;
      setExtracting(true);
      try {
        const extracted = await extractPdfText(await file.arrayBuffer());
        setTitle((prev) => (prev.trim() ? prev : documentTitleFromFileName(file.name)));
        setContent(extracted.text);
        setFileName(file.name.slice(0, 200));
      } catch (err) {
        const key =
          err instanceof PdfExtractError ? PDF_ERROR_KEYS[err.code] : "documents.formFileReadError";
        setFormError(t(key));
      } finally {
        extractingRef.current = false;
        setExtracting(false);
      }
      return;
    }
    if (file.size > DOCUMENT_MAX_UPLOAD_BYTES) {
      setFormError(t("documents.formFileTooLarge"));
      return;
    }
    try {
      const text = await file.text();
      setTitle((prev) => (prev.trim() ? prev : file.name.replace(/\.[^.]+$/, "").slice(0, 160)));
      setContent(text.slice(0, DOCUMENT_MAX_CHARS));
      setFileName(file.name.slice(0, 200));
    } catch {
      setFormError(t("documents.formFileReadError"));
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (extracting || extractingRef.current) return;
    setFormError("");
    if (!title.trim() || !content.trim()) {
      setFormError(t("documents.required"));
      return;
    }
    if (content.length > DOCUMENT_MAX_CHARS) {
      setFormError(t("documents.required"));
      return;
    }
    createMut.mutate({
      title: title.trim(),
      content,
      fileName: fileName?.trim() || undefined,
    });
  };

  const canManage = listQuery.data?.canManage === true;
  const documents = listQuery.data?.documents ?? [];

  return (
    <div className="min-h-screen bg-background text-foreground p-6 max-w-5xl mx-auto">
      <Link
        to="/dashboard"
        className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground mb-4"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> {t("documents.backToDashboard")}
      </Link>

      <div className="flex items-start gap-3 mb-5">
        <div className="h-9 w-9 rounded-md bg-primary/10 border border-primary/20 grid place-items-center shrink-0">
          <BookOpenText className="h-4.5 w-4.5 text-primary" />
        </div>
        <div>
          <h1 className="text-xl font-semibold">{t("documents.title")}</h1>
          <p className="text-xs text-muted-foreground mt-1 max-w-2xl">{t("documents.subtitle")}</p>
        </div>
      </div>

      {/* Busca nos trechos */}
      <Card className="mb-5">
        <CardContent className="p-4 space-y-3">
          <div className="relative">
            <MagnifyingGlass className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("documents.searchPlaceholder")}
              aria-label={t("documents.searchAria")}
              className="pl-8"
            />
          </div>
          {!searchEnabled ? (
            <p className="text-[11px] text-muted-foreground">{t("documents.searchHint")}</p>
          ) : searchPending || searchQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">{t("common.loading")}</p>
          ) : searchQuery.isError ? (
            <ErrorState
              message={(searchQuery.error as Error)?.message ?? t("common.error")}
              onRetry={() => searchQuery.refetch()}
            />
          ) : (
            <>
              {searchQuery.data?.semanticStatus === "failed" && (
                <p role="status" className="text-xs text-amber-600 dark:text-amber-400">
                  {t("documents.searchSemanticFailed")}
                </p>
              )}
              {(searchQuery.data?.results?.length ?? 0) === 0 ? (
                <p className="text-xs text-muted-foreground">{t("documents.searchEmpty")}</p>
              ) : (
                <div className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("documents.searchResults")}
                  </h2>
                  {searchQuery.data!.results.map((r) => (
                    <div
                      key={r.chunkId}
                      className="rounded-md border border-border bg-background p-3"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[12px] font-medium flex items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                          {r.title}
                          {r.matchType === "semantic" && (
                            <span className="rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                              {t("documents.semanticMatch")}
                            </span>
                          )}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-mono">
                          {r.chunkIndex !== null ? `#${r.chunkIndex + 1}` : ""}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground whitespace-pre-wrap break-words">
                        {r.chunkText}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* Lista */}
        <section className="lg:col-span-3">
          <h2 className="text-sm font-semibold mb-2">{t("documents.listTitle")}</h2>
          {listQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">{t("common.loading")}</p>
          ) : listQuery.isError ? (
            <ErrorState
              message={(listQuery.error as Error)?.message ?? t("common.error")}
              onRetry={() => listQuery.refetch()}
            />
          ) : documents.length === 0 ? (
            <EmptyState
              icon={<BookOpenText className="h-5 w-5" />}
              title={t("documents.listEmpty")}
              description={t("documents.listEmptyHint")}
            />
          ) : (
            <div className="space-y-2">
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  className="rounded-md border border-border bg-card p-3 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <h3 className="text-[13px] font-medium truncate">{doc.title}</h3>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {t("documents.chunkCount", { count: doc.chunkCount })} ·{" "}
                      {t("documents.createdAt", { date: formatDate(doc.createdAt) })}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {t("documents.embeddingCoverage", {
                        embedded: doc.embeddedChunkCount,
                        total: doc.chunkCount,
                      })}
                    </p>
                  </div>
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setPendingDelete({ id: doc.id, title: doc.title })}
                      aria-label={t("documents.deleteAria", { title: doc.title })}
                    >
                      <Trash className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          {!listQuery.isLoading && !listQuery.isError && listQuery.data && !canManage && (
            <p className="text-[11px] text-muted-foreground mt-3">{t("documents.readOnly")}</p>
          )}
        </section>

        {/* Formulario */}
        <section className="lg:col-span-2">
          {canManage && (
            <Card>
              <CardContent className="p-4">
                <form onSubmit={submit} className="space-y-3">
                  <h2 className="text-sm font-semibold">{t("documents.formTitle")}</h2>
                  <div>
                    <Label htmlFor="doc-title">{t("documents.formTitleLabel")}</Label>
                    <Input
                      id="doc-title"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={t("documents.formTitlePlaceholder")}
                      maxLength={160}
                      disabled={extracting}
                      className="mt-1.5"
                    />
                  </div>
                  <div>
                    <Label htmlFor="doc-content">{t("documents.formContentLabel")}</Label>
                    <Textarea
                      id="doc-content"
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      placeholder={t("documents.formContentPlaceholder")}
                      maxLength={DOCUMENT_MAX_CHARS}
                      disabled={extracting}
                      className="mt-1.5 min-h-[140px]"
                    />
                  </div>
                  <div>
                    <Label htmlFor="doc-file" className="flex items-center gap-1.5">
                      <UploadSimple className="h-3.5 w-3.5" />
                      {t("documents.formFileLabel")}
                    </Label>
                    <input
                      ref={fileInputRef}
                      id="doc-file"
                      type="file"
                      disabled={extracting}
                      accept=".pdf,.txt,.md,.csv,.json,application/pdf,text/plain,text/markdown,text/csv,application/json"
                      aria-label={t("documents.fileInputAria")}
                      onChange={(e) => void onFile(e.target.files?.[0])}
                      className="mt-1.5 block w-full text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border file:bg-background file:px-2.5 file:py-1 file:text-xs file:text-foreground hover:file:bg-accent"
                    />
                    {extracting && (
                      <p
                        role="status"
                        className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"
                      >
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        {t("documents.formPdfExtracting")}
                      </p>
                    )}
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      {t("documents.semanticNotice")}
                    </p>
                    {listQuery.data?.semanticAvailable === false && (
                      <p
                        role="status"
                        className="mt-1 text-[11px] text-amber-600 dark:text-amber-400"
                      >
                        {t("documents.semanticUnavailable")}
                      </p>
                    )}
                  </div>
                  {formError && (
                    <p role="alert" className="text-xs text-destructive">
                      {formError}
                    </p>
                  )}
                  <Button
                    type="submit"
                    disabled={createMut.isPending || extracting}
                    className="w-full"
                  >
                    {createMut.isPending ? <CircleNotch className="h-4 w-4 animate-spin" /> : null}
                    {createMut.isPending ? t("documents.formSaving") : t("documents.formSubmit")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}
        </section>
      </div>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingDelete?.title}</AlertDialogTitle>
            <AlertDialogDescription>{t("documents.confirmDelete")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => pendingDelete && deleteMut.mutate(pendingDelete.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
