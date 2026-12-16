// Setup compartilhado do Vitest.
//
// Node 25+ expõe um `localStorage` global experimental que devolve `undefined`
// quando o processo não foi iniciado com `--localstorage-file`. No ambiente
// jsdom isso sombreia o `localStorage` do próprio jsdom e quebra qualquer store
// persistida em testes. Restauramos um Storage em memória apenas quando o
// window existe e o localStorage global está indisponível.
function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(String(key), String(value));
    },
  };
  return storage;
}

if (typeof window !== "undefined") {
  try {
    if (!globalThis.localStorage) {
      Object.defineProperty(globalThis, "localStorage", {
        value: createMemoryStorage(),
        configurable: true,
        writable: true,
      });
    }
  } catch {
    // Ambiente sem suporte a redefinição: mantém o comportamento nativo.
  }
}
