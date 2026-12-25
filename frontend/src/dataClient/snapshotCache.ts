// Share work across components, but let each subscriber cancel independently.
const pending = new Map<string, Promise<unknown>>();
const cache = new Map<string, {version: string; value: unknown}>();
const lists = new Map<string, {time: number; files: Record<string, string>}>();

function share<T>(key: string, signal: AbortSignal | undefined, load: () => Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  let task = pending.get(key) as Promise<T> | undefined;
  if (!task) {
    task = load().finally(() => pending.delete(key));
    pending.set(key, task);
  }
  if (!signal) return task;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, {once: true});
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

async function request(path: string) {
  const url = `${import.meta.env.BASE_URL}data/${path}?t=${Date.now()}`;
  return fetch(url, {cache: "no-store", signal: AbortSignal.timeout(20_000)});
}

export async function readPart<T>(path: string, version: string, signal?: AbortSignal, force = false): Promise<T> {
  signal?.throwIfAborted();
  const saved = cache.get(path);
  if (!force && saved?.version === version) return saved.value as T;
  return share(path + version + force, signal, async () => {
    const response = await request(path);
    if (!response.ok) throw new Error("새 자료가 아직 게시되지 않았습니다.");
    const bytes = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const actual = Array.from(digest, n => n.toString(16).padStart(2, "0")).join("");
    if (actual !== version) throw new Error("게시된 자료의 버전이 다릅니다. 잠시 후 다시 확인합니다.");
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const value = await new Response(stream).json() as T;
    cache.delete(path);
    cache.set(path, {version, value});
    if (cache.size > 12) cache.delete(cache.keys().next().value!);
    return value;
  });
}

export async function calendarPart<T>(market: string, path: string, fallback: () => Promise<T>, signal?: AbortSignal, force = false) {
  if (!/^[a-z0-9-]+$/.test(market) || !globalThis.crypto?.subtle) return fallback();
  const last = lists.get(market);
  const files = !force && last && Date.now() - last.time < 5000 ? last.files :
    await share("versions/" + market + force, signal, async () => {
      const response = await request("versions/" + market + ".json");
      if (response.status === 404 && !last) return undefined;
      if (!response.ok) throw new Error("자료 버전을 확인하지 못했습니다.");
      const files = await response.json() as Record<string, string>;
      lists.set(market, {files, time: Date.now()});
      return files;
    });
  const version = files?.[path];
  return version ? readPart<T>(path, version, signal, force) : fallback();
}
