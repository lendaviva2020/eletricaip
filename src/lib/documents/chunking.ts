/**
 * Preparação de documentos/manuais da organização para a base `knowledge_*`.
 *
 * Funções puras e determinísticas: o texto é normalizado e dividido em trechos
 * com sobreposição limitada, sem inventar conteúdo nem gerar embeddings.
 */
export const DOCUMENT_MAX_CHARS = 200_000;
export const DOCUMENT_MAX_UPLOAD_BYTES = 1024 * 1024;
export const CHUNK_MAX_CHARS = 1200;
export const CHUNK_OVERLAP_CHARS = 150;

export interface DocumentChunk {
  /** Posição do trecho no documento (0 = primeiro). */
  readonly index: number;
  readonly text: string;
}

/** Normaliza quebras de linha, remove NUL e espaços à direita de cada linha. */
export function normalizeDocumentText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\u0000")
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Divide um bloco maior que o limite em pedaços por palavra (ou fatia, se for um token gigante). */
function splitOversizedBlock(block: string, maxChars: number): string[] {
  if (block.length <= maxChars) return [block];
  const out: string[] = [];
  let current = "";
  for (const word of block.split(/\s+/).filter(Boolean)) {
    if (word.length > maxChars) {
      if (current) {
        out.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxChars) {
        out.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars) {
      if (current) out.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Cauda do trecho anterior (respeitando limite de palavra) para dar contexto ao próximo. */
function tailOverlap(text: string, maxOverlap: number): string {
  if (maxOverlap <= 0 || text.length <= maxOverlap) return "";
  const tail = text.slice(text.length - maxOverlap);
  const firstSpace = tail.search(/\s/);
  return firstSpace >= 0 ? tail.slice(firstSpace).trim() : "";
}

export function splitIntoChunks(
  text: string,
  opts: { readonly maxChars?: number; readonly overlapChars?: number } = {},
): DocumentChunk[] {
  const maxChars = Math.max(100, opts.maxChars ?? CHUNK_MAX_CHARS);
  const overlapChars = Math.max(
    0,
    Math.min(opts.overlapChars ?? CHUNK_OVERLAP_CHARS, maxChars - 1),
  );
  const normalized = normalizeDocumentText(text);
  if (!normalized) return [];

  const blocks = normalized
    .split(/\n{2,}/)
    .flatMap((paragraph) => splitOversizedBlock(paragraph.trim(), maxChars))
    .filter(Boolean);

  const texts: string[] = [];
  let current = "";
  for (const block of blocks) {
    if (!current) {
      current = block;
      continue;
    }
    const candidate = `${current}\n\n${block}`;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    texts.push(current);
    const overlap = tailOverlap(current, overlapChars);
    const withOverlap = overlap ? `${overlap}\n\n${block}` : block;
    current = withOverlap.length <= maxChars ? withOverlap : block;
  }
  if (current) texts.push(current);

  return texts.map((chunk, index) => ({ index, text: chunk }));
}

/** Tira o título do nome do arquivo (sem diretório nem extensão). */
export function documentTitleFromFileName(fileName: string): string {
  const base = fileName
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]+$/, "")
    .trim();
  return base.slice(0, 160);
}
