// Kết nối Bluejay Booking Engine API v2 (chỉ chạy phía máy chủ).
// Khóa API và đường proxy là bí mật: lưu ở config/bluejay.json (không đưa lên GitHub, không trả ra ngoài).
import fs from "fs/promises";
import path from "path";
import http from "http";
import https from "https";
import tls from "tls";

const CONFIG_FILE = path.join(process.cwd(), "config", "bluejay.json");
// Khóa của Nine Housing chạy trên máy api-pms (theo trạm báo đơn); tài liệu Bluejay lại ghi api1. Thử lần lượt, đúng địa chỉ nào thì lưu lại.
export const BLUEJAY_BASES = ["https://api-pms.bluejaypms.com/api/v2", "https://api-pms.bluejaypms.com/v2", "https://api1.bluejaypms.com/api/v2"];
// Tài liệu Bluejay ghi "apikey gửi trong Header" nhưng không nói rõ tên; thử lần lượt các tên này.
export const HEADER_NAMES = ["apikey", "ApiKey", "api-key", "x-api-key"];

export interface BluejayConfig {
  api_key?: string;
  header_name?: string;
  property_id?: string;
  base_url?: string;
  booking_url?: string; // link đặt phòng Bluejay cho khách; có link thì nút Đặt phòng trên web mở link này
  auto_booking?: string; // "on" | "test" | "off": web tự tạo đơn trên Bluejay, xem src/lib/autoBooking.ts
  price_sheet_url?: string; // link Google Sheet báo giá ngắn hạn, để web và Nine lấy giá
  proxy_url?: string; // ví dụ http://user:pass@144.79.12.110:8080 – dùng khi Bluejay chỉ cho phép địa chỉ IP của proxy
}

export async function readBluejayConfig(): Promise<BluejayConfig> {
  try {
    return JSON.parse(await fs.readFile(CONFIG_FILE, "utf-8")) as BluejayConfig;
  } catch {
    return {};
  }
}

export async function writeBluejayConfig(patch: BluejayConfig): Promise<BluejayConfig> {
  const next: BluejayConfig = { ...(await readBluejayConfig()) };
  (Object.keys(patch) as (keyof BluejayConfig)[]).forEach((k) => {
    const v = patch[k];
    if (typeof v === "string") next[k] = v.trim();
  });
  await fs.mkdir(path.dirname(CONFIG_FILE), { recursive: true });
  await fs.writeFile(CONFIG_FILE, JSON.stringify(next, null, 2), { encoding: "utf-8", mode: 0o600 });
  return next;
}

export interface BluejayResult {
  status: number; // 0 = không kết nối được
  ok: boolean;
  json: unknown;
  text: string;
  error?: string;
}

/** Gọi HTTPS, có thể đi qua proxy HTTP (CONNECT). */
function rawRequest(url: string, method: string, headers: Record<string, string>, body: string | undefined, proxyUrl: string | undefined, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const finish = (socket?: tls.TLSSocket) => {
      const req = https.request(
        {
          host: target.hostname,
          port: 443,
          path: target.pathname + target.search,
          method,
          headers: { ...headers, host: target.hostname, ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}) },
          ...(socket ? { createConnection: () => socket } : {}),
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString("utf-8") }));
        }
      );
      req.on("timeout", () => req.destroy(new Error("Quá thời gian chờ")));
      req.on("error", reject);
      if (body) req.write(body);
      req.end();
    };

    if (!proxyUrl) return finish();
    let proxy: URL;
    try {
      proxy = new URL(proxyUrl);
    } catch {
      return reject(new Error("Địa chỉ proxy không hợp lệ"));
    }
    const auth = proxy.username ? "Basic " + Buffer.from(decodeURIComponent(proxy.username) + ":" + decodeURIComponent(proxy.password)).toString("base64") : "";
    const connect = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: "CONNECT",
      path: `${target.hostname}:443`,
      headers: { host: `${target.hostname}:443`, ...(auth ? { "proxy-authorization": auth } : {}) },
      timeout: timeoutMs,
    });
    connect.on("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new Error(`Proxy từ chối (mã ${res.statusCode})`));
      }
      const secure = tls.connect({ socket, servername: target.hostname }, () => finish(secure));
      secure.on("error", reject);
    });
    connect.on("timeout", () => connect.destroy(new Error("Proxy quá thời gian chờ")));
    connect.on("error", reject);
    connect.end();
  });
}

export async function bluejayRequest(
  cfg: BluejayConfig,
  endpoint: string,
  opts: { method?: "GET" | "POST"; query?: Record<string, string | number | undefined>; body?: unknown; headerName?: string; baseUrl?: string; timeoutMs?: number } = {}
): Promise<BluejayResult> {
  if (!cfg.api_key) return { status: 0, ok: false, json: null, text: "", error: "Chưa lưu khóa API Bluejay" };
  const url = new URL((opts.baseUrl || cfg.base_url || BLUEJAY_BASES[0]) + endpoint);
  Object.entries(opts.query || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  });
  const headers: Record<string, string> = { accept: "application/json", [opts.headerName || cfg.header_name || HEADER_NAMES[0]]: cfg.api_key };
  const body = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  if (body) headers["content-type"] = "application/json";
  try {
    const r = await rawRequest(url.toString(), opts.method || "GET", headers, body, cfg.proxy_url || undefined, opts.timeoutMs || 25000);
    let json: unknown = null;
    try {
      json = JSON.parse(r.text);
    } catch { /* không phải JSON (ví dụ trang chặn của Cloudflare) */ }
    const failed = bluejayErrorOf(json);
    return { status: r.status, ok: r.status >= 200 && r.status < 300 && !failed, json, text: r.text.slice(0, 4000), ...(failed ? { error: failed } : {}) };
  } catch (e) {
    return { status: 0, ok: false, json: null, text: "", error: e instanceof Error ? e.message : "Lỗi mạng" };
  }
}

/** Lỗi Bluejay trả trong JSON: { errors: [{ code, message, detail }] } hoặc { error: { code, message } }. */
export function bluejayErrorOf(json: unknown): string {
  if (!json || typeof json !== "object") return "";
  const j = json as { errors?: unknown; error?: unknown };
  const e = (Array.isArray(j.errors) ? j.errors[0] : j.errors) || j.error;
  if (!e) return "";
  if (typeof e !== "object") return String(e);
  // Bluejay có lúc trả chi tiết là một đối tượng: { detail: { message: "…" } }
  const text = (v: unknown): string => (v && typeof v === "object" ? text((v as Record<string, unknown>).message) : v ? String(v) : "");
  const { code, message, title, detail } = e as Record<string, unknown>;
  return text(detail) || text(message) || text(title) || text(code) || "Bluejay báo lỗi";
}

/** Các cơ sở mà khóa này xem được, trong câu trả lời của /properties. */
function propertiesOf(json: unknown, depth = 0): { id: string; title: string }[] {
  if (depth > 5 || !json || typeof json !== "object") return [];
  const list = (json as { properties?: unknown }).properties;
  if (Array.isArray(list)) return list.map((x) => ({ id: String((x as Record<string, unknown>)?.id ?? ""), title: String((x as Record<string, unknown>)?.title ?? "") }));
  for (const v of Object.values(json)) { const r = propertiesOf(v, depth + 1); if (r.length) return r; }
  return [];
}

/**
 * Thử kết nối: tìm địa chỉ và tên header đúng, lưu lại nếu khóa xem được đúng cơ sở đã nhập.
 * Khóa chạy được nhưng thuộc khách sạn khác (ví dụ khóa mẫu trong tài liệu Bluejay) thì KHÔNG tính là thành công.
 */
export async function testBluejay(cfg: BluejayConfig) {
  let wrongOwner = "";
  const tried: { base: string; header: string; status: number; note: string }[] = [];
  const first = <T,>(saved: T | undefined, all: T[]) => (saved ? [saved, ...all.filter((x) => x !== saved)] : all);
  for (const baseUrl of first(cfg.base_url, BLUEJAY_BASES)) {
    for (const headerName of first(cfg.header_name, HEADER_NAMES)) {
      const r = await bluejayRequest(cfg, "/properties", { baseUrl, headerName, query: { limit: 50 } });
      const blocked = !r.json && /cloudflare|access denied|forbidden|blocked/i.test(r.text);
      const note = (r.status === 401 ? "Bluejay không nhận khóa này. " : "") + (r.error || (blocked ? "Bị chặn trước khi tới Bluejay (thường do địa chỉ IP chưa được cho phép)" : r.ok && r.json ? "Thành công" : r.text.replace(/\s+/g, " ").slice(0, 200)));
      tried.push({ base: baseUrl, header: headerName, status: r.status, note });
      if (r.ok && r.json) {
        const seen = propertiesOf(r.json);
        let problem = "";
        if (cfg.property_id && !seen.some((p) => p.id === cfg.property_id)) {
          // Cơ sở chưa có gói giá nguồn BE không hiện trong danh sách, nên hỏi thẳng loại phòng của cơ sở đó
          const own = await bluejayRequest(cfg, "/roomtypes", { baseUrl, headerName, query: { property: cfg.property_id, limit: 1 } });
          if (!own.ok || !own.json) problem = own.error || `mã ${own.status}`;
        }
        if (!problem) {
          await writeBluejayConfig({ base_url: baseUrl, header_name: headerName });
          return { ok: true, header: headerName, tried, data: r.json, error: "" };
        }
        wrongOwner = `Khóa này không dùng được cho cơ sở ${cfg.property_id} (${problem}). Khóa đang xem được: ${seen.map((p) => p.title).slice(0, 5).join(", ") || "không cơ sở nào"}. Cần khóa Bluejay cấp riêng cho Nine Housing`;
        tried[tried.length - 1].note = wrongOwner;
        break;
      }
      // Lỗi mạng, bị chặn IP hoặc sai đường dẫn: đổi tên header cũng vô ích, sang địa chỉ khác
      if (r.status === 0 || r.status === 404 || blocked) break;
    }
  }
  await writeBluejayConfig({ base_url: "", header_name: "" }); // chưa chắc đúng thì coi như chưa kết nối, công tắc tự tạo đơn cũng không chạy
  return { ok: false, header: "", tried, data: null, error: wrongOwner };
}

/** Cắt bớt dữ liệu trả về để xem cấu trúc mà không quá dài, và bỏ thông tin liên hệ. */
export function trimForView(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) {
    const max = depth === 0 ? 60 : 40;
    const out = value.slice(0, max).map((v) => trimForView(v, depth + 1));
    if (value.length > max) out.push(`… còn ${value.length - max} mục`);
    return out;
  }
  if (value && typeof value === "object") {
    const o: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([k, v]) => {
      if (/photo|image|description|descsription|content|amenit/i.test(k)) {
        o[k] = Array.isArray(v) ? `[${v.length} mục]` : typeof v === "string" ? v.slice(0, 60) : v && typeof v === "object" ? "{…}" : v;
      } else if (/email|phone/i.test(k)) {
        o[k] = v ? "(có)" : v;
      } else o[k] = depth > 10 ? "…" : trimForView(v, depth + 1);
    });
    return o;
  }
  if (typeof value === "string") return value.slice(0, 200);
  return value;
}
