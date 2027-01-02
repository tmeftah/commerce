import { saveBlob } from "./csv";
import { recordIncident } from "./incidents";
import { PICTURE } from "./picture";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** Refused before being sent (e.g. no customer chosen): shown like the server's own refusals. */
export class FormError extends ApiError {
  constructor(fields: Record<string, string>) {
    super(0, "invalid", Object.values(fields)[0], fields);
  }
}

/** The server understood and said no: asking again gets the same answer. */
export const isRefusal = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500;

/** What to tell the user about any failed request. */
export const errorMessage = (e: unknown) => (e instanceof ApiError ? e.message : "Erreur réseau — vérifiez la connexion au serveur.");

type Query = Record<string, string | number | boolean | null | undefined>;

function url(path: string, query?: Query) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  const s = qs.toString();
  return `/api${path}${s ? `?${s}` : ""}`;
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

/** fetch, remembering a server that can't be reached. */
async function send(method: string, path: string, query?: Query, init: RequestInit = {}): Promise<Response> {
  if (PICTURE && method !== "GET") throw new ApiError(0, "picture", "Image du manuel : rien n'y est enregistré.");
  try {
    return await fetch(url(path, query), { method, credentials: "same-origin", ...init });
  } catch (e) {
    recordIncident({ status: 0, message: "Serveur injoignable", request: `${method} ${path}` });
    throw e;
  }
}

/** The refusal of the server, as an error. A session to open again is not worth remembering. */
function refusal(res: Response, e: { code?: string; message?: string; fields?: Record<string, string> }, request: string): ApiError {
  const error = new ApiError(res.status, e.code ?? "error", e.message ?? `Erreur ${res.status}`, e.fields ?? {});
  if (res.status !== 401) recordIncident({ status: res.status, message: [error.message, ...Object.values(error.fields).filter((m) => m !== error.message)].join(" · "), request });
  return error;
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const res = await send(method, path, query, body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  if (res.status === 401 && !path.startsWith("/auth/login")) onUnauthorized();
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw refusal(res, data?.error ?? {}, `${method} ${path}`);
  return data as T;
}

/** A file made by the server, saved under the name the server gives it. */
async function downloadFile(path: string, query?: Query): Promise<void> {
  const res = await send("GET", path, query);
  if (res.status === 401) onUnauthorized();
  if (!res.ok) throw refusal(res, (await res.json().catch(() => null))?.error ?? {}, `GET ${path}`);
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "fichier";
  saveBlob(name, await res.blob());
}

export const api = {
  download: downloadFile,
  get: <T>(path: string, query?: Query) => request<T>("GET", path, undefined, query),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  del: <T = { ok: true }>(path: string) => request<T>("DELETE", path),
};

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  /** Totals of all the pages, by column of the list. */
  sums?: Record<string, number>;
  /** Columns the list can be sorted by. */
  sorts?: string[];
}
