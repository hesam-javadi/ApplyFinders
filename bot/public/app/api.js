// API client for /api/* (contract: mini-app PLAN.md section 4).
// In mock mode the same calls are answered in memory by mock.js.
import { initData } from "./tg.js";

export class ApiError extends Error {
  /** kind: "unauthorized" | "bad_request" | "not_found" | "server" | "network" */
  constructor(kind, message, status = 0) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export const MESSAGES = {
  unauthorized: "لطفاً برنامه را دوباره از داخل ربات باز کنید.",
  not_found: "این موقعیت دیگر در دسترس نیست.",
  server: "مشکلی پیش آمد. لطفاً دوباره تلاش کنید.",
  network: "اتصال برقرار نشد. اینترنت را بررسی کنید و دوباره تلاش کنید.",
};

const params = new URLSearchParams(location.search);
// Automatic mock mode only outside Telegram. Inside Telegram an empty initData
// must reach the server and end in the "reopen from the bot" screen, not fake data.
const outsideTelegram = !window.Telegram?.WebApp || window.Telegram.WebApp.platform === "unknown";
export const mockMode = params.get("mock") === "1" || (params.get("mock") !== "0" && !initData && outsideTelegram);

let mock = null;
let onUnauthorized = () => {};

/** Called once with a handler that shows the "reopen from the bot" screen. */
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

async function request(method, path, body) {
  if (mockMode) {
    mock ??= await import("./mock.js");
    const r = await mock.handle(method, path, body);
    return handleResponse(r.status, r.body);
  }
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: {
        Authorization: `tma ${initData}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("network", MESSAGES.network);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    // non-JSON error page; handled by status below
  }
  return handleResponse(res.status, data);
}

function handleResponse(status, data) {
  if (status >= 200 && status < 300) return data;
  if (status === 401) {
    onUnauthorized();
    throw new ApiError("unauthorized", MESSAGES.unauthorized, status);
  }
  if (status === 400) {
    const msg = typeof data?.message === "string" && data.message ? data.message : MESSAGES.server;
    throw new ApiError("bad_request", msg, status);
  }
  if (status === 404) throw new ApiError("not_found", MESSAGES.not_found, status);
  throw new ApiError("server", MESSAGES.server, status);
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)).toString();

export const api = {
  bootstrap: () => request("GET", "/api/bootstrap"),
  explore: ({ country, level = "", area = "", funded = false, page = 0 }) =>
    request("GET", `/api/explore?${qs({ country, level, area, funded: funded ? 1 : 0, page })}`),
  exploreCounts: ({ level = "", area = "", funded = false }) =>
    request("GET", `/api/explore/counts?${qs({ level, area, funded: funded ? 1 : 0 })}`),
  saved: () => request("GET", "/api/saved"),
  latest: () => request("GET", "/api/latest"),
  posting: (id) => request("GET", `/api/postings/${encodeURIComponent(id)}`),
  save: (id) => request("POST", "/api/saved", { id }),
  unsave: (id) => request("DELETE", `/api/saved/${encodeURIComponent(id)}`),
  hide: (id) => request("POST", "/api/hidden", { id }),
  saveProfile: (profile, digestMode) => request("PUT", "/api/profile", { profile, digestMode }),
  setPaused: (paused) => request("PUT", "/api/paused", { paused }),
};
