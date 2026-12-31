// Phòng trống theo Bluejay (chỉ đọc) ghép với giá trong Sheet của Nine Housing. Không dùng giá gói trên Bluejay.
import { bluejayRequest, readBluejayConfig } from "@/lib/bluejay";
import { buildingOf, getPrices, Kind, kindOf, matchRows, PriceRow, quoteRow } from "@/lib/priceSheet";

export interface RoomOption {
  building: string;
  title: string;
  kind: Kind | "";
  rooms: number[];
  available: number; // số căn Bluejay đang mở bán trực tuyến cho cả kỳ ở
  total: number | null; // tổng tiền phòng theo Sheet, chưa gồm thuế và phí; null = Sheet không có dòng khớp
  totalMax: number | null; // khác total khi loại phòng gộp nhiều mức giá
  nights: { night: string; price: number }[];
}
export interface Availability { ok: boolean; error?: string; options: RoomOption[]; priceSource: string }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const cache = new Map<string, { at: number; value: Availability }>();

export function vnToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
}

export function validRange(from: unknown, to: unknown): string {
  if (typeof from !== "string" || typeof to !== "string" || !DATE.test(from) || !DATE.test(to)) return "Ngày không hợp lệ";
  const a = Date.parse(from + "T00:00:00Z");
  const b = Date.parse(to + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b)) return "Ngày không hợp lệ";
  if (b <= a) return "Ngày trả phòng phải sau ngày nhận phòng";
  if (from < vnToday()) return "Ngày nhận phòng đã qua";
  if (b - a > 90 * 86400000) return "Kỳ ở quá dài, lễ tân báo giá riêng";
  return "";
}

/** Bluejay có thể bọc danh sách trong data / attributes: tìm mảng loại phòng ở bất kỳ tầng nào. */
export function findRoomTypes(json: unknown, depth = 0): Record<string, unknown>[] | null {
  if (depth > 6 || !json || typeof json !== "object") return null;
  if (Array.isArray(json)) {
    if (json.length && json.every((x) => x && typeof x === "object" && "title" in x && "available" in x)) return json as Record<string, unknown>[];
    for (const x of json) { const r = findRoomTypes(x, depth + 1); if (r) return r; }
    return null;
  }
  for (const v of Object.values(json)) { const r = findRoomTypes(v, depth + 1); if (r) return r; }
  return null;
}

export function toOption(raw: Record<string, unknown>, rows: PriceRow[], from: string, to: string): RoomOption | null {
  const title = String(raw.title || "");
  const building = buildingOf(title);
  if (!building) return null;
  const inside = (title.match(/\(([^)]*\d{3}[^)]*)\)/)?.[1] || "") + " " + (title.match(/\bP\.?\s*\d{3,4}\b/i)?.[0] || "");
  const rooms = Array.from(new Set(Array.from(inside.matchAll(/\d{3,4}/g), (m) => Number(m[0]))));
  const kind = kindOf(title);
  const matched = kind || rooms.length ? matchRows(rows, building, kind, rooms) : [];
  const quotes = matched.map((r) => quoteRow(r, from, to)).sort((a, b) => a.total - b.total);
  return {
    building, title, kind, rooms,
    available: Math.max(0, Number(raw.available) || 0),
    total: quotes.length ? quotes[0].total : null,
    totalMax: quotes.length ? quotes[quotes.length - 1].total : null,
    nights: quotes.length ? quotes[0].nights : [],
  };
}

export async function searchRooms(from: string, to: string, adults: number): Promise<Availability> {
  const prices = await getPrices();
  const fail = (error: string): Availability => ({ ok: false, error, options: [], priceSource: prices.source });
  const bad = validRange(from, to);
  if (bad) return fail(bad);
  const cfg = await readBluejayConfig();
  if (!cfg.api_key || !cfg.property_id) return fail("Web chưa nối Bluejay");
  const key = `${from}|${to}|${adults}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.value;
  const r = await bluejayRequest(cfg, "/search-roomtypes", { timeoutMs: 12000, query: { property: cfg.property_id, from, to, adult: adults, child: 0, lang: "vi-VN", limit: 100 } });
  const list = r.ok ? findRoomTypes(r.json) : null;
  if (!list) {
    console.error("availability: Bluejay", r.status, r.error || "");
    return fail("Chưa xem được lịch Bluejay lúc này");
  }
  const value: Availability = {
    ok: true,
    priceSource: prices.source,
    options: list.map((x) => toOption(x, prices.rows, from, to)).filter((x): x is RoomOption => !!x),
  };
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}
