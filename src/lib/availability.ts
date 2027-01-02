// Phòng trống theo Bluejay (chỉ đọc) ghép với giá trong Sheet của Nine Housing. Không dùng giá gói trên Bluejay.
import { BluejayConfig, bluejayRequest, readBluejayConfig } from "@/lib/bluejay";
import { buildingOf, getPrices, Kind, kindOf, matchRows, PriceRow, quoteRow } from "@/lib/priceSheet";

export interface RoomRate {
  id: number; // gói giá trên Bluejay
  title: string;
  total: number; // giá Bluejay đang bán cho cả kỳ, chỉ để đối chiếu
  maxGuests: number; // 0 = không rõ
  arrival: string;
  departure: string;
  meals: { breakfast: boolean; lunch: boolean; dinner: boolean };
}
export interface RoomOption {
  id: number; // mã loại phòng trên Bluejay
  rates: RoomRate[];
  building: string;
  title: string;
  kind: Kind | "";
  rooms: number[];
  maxGuests: number; // số khách tối đa theo Bluejay, 0 = không rõ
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

/** Danh sách nằm ở (data.)attributes. Bluejay chỉ trả loại phòng còn trống, nên danh sách rỗng là câu trả lời hợp lệ. Bluejay có thể bọc danh sách trong data / attributes: tìm mảng loại phòng ở bất kỳ tầng nào. */
export function findRoomTypes(json: unknown, depth = 0): Record<string, unknown>[] | null {
  if (depth > 6 || !json || typeof json !== "object") return null;
  const attrs = (json as { attributes?: unknown }).attributes;
  if (Array.isArray(attrs) && !attrs.length) return [];
  if (Array.isArray(json)) {
    if (json.length && json.every((x) => x && typeof x === "object" && "title" in x && "available" in x)) return json as Record<string, unknown>[];
    for (const x of json) { const r = findRoomTypes(x, depth + 1); if (r) return r; }
    return null;
  }
  for (const v of Object.values(json)) { const r = findRoomTypes(v, depth + 1); if (r) return r; }
  return null;
}

const hour = (v: unknown, fallback: string) => (typeof v === "string" && /^\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : fallback);

function toRates(raw: unknown): RoomRate[] {
  return (Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [])
    .filter((r) => r && Number(r.rateplan_id) > 0)
    .map((r) => {
      const m = (r.mealplan || {}) as Record<string, unknown>;
      return {
        id: Number(r.rateplan_id),
        title: String(r.title || ""),
        total: Number(r.total) || 0,
        maxGuests: Number(r.inclu_adult) || Number(r.inclu_max) || 0, // thêm người lớn thì có phụ thu, để lễ tân báo
        arrival: hour(r.arrival, hour(r.check_in, "14:00")),
        departure: hour(r.departure, hour(r.check_out, "12:00")),
        meals: { breakfast: m.breakfast === true, lunch: m.lunch === true, dinner: m.dinner === true },
      };
    });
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
    id: Number(raw.id) || 0, rates: toRates(raw.rates),
    building, title, kind, rooms,
    maxGuests: Number(raw.occ_max) || 0,
    available: Math.max(0, Number(raw.available) || 0),
    total: quotes.length ? quotes[0].total : null,
    totalMax: quotes.length ? quotes[quotes.length - 1].total : null,
    nights: quotes.length ? quotes[0].nights : [],
  };
}

/** Lấy đủ các trang: Bluejay mặc định chỉ trả 20 dòng, và có thể tự giới hạn số dòng mỗi trang. */
async function fetchRoomTypes(cfg: BluejayConfig, query: Record<string, string | number>): Promise<Record<string, unknown>[] | null> {
  const all = new Map<string, Record<string, unknown>>();
  for (let page = 1; page <= 10; page++) {
    const r = await bluejayRequest(cfg, "/search-roomtypes", { timeoutMs: 12000, query: { ...query, page, limit: 100 } });
    const list = r.ok ? findRoomTypes(r.json) : null;
    if (!list) {
      console.error("availability: Bluejay", r.status, r.error || "");
      return null; // thiếu trang thì coi như chưa xem được, tránh tư vấn sót phòng
    }
    const before = all.size;
    list.forEach((x) => all.set(String(x.id ?? x.title), x));
    const meta = (r.json as { meta?: { total?: unknown; limit?: unknown } })?.meta;
    const total = Number(meta?.total) || 0;
    // Hết khi đã đủ tổng số, trang này không thêm gì mới, hoặc Bluejay không cho biết tổng và trang chưa đầy
    if (all.size === before || (total ? all.size >= total : list.length % 20 !== 0)) break;
  }
  return Array.from(all.values());
}

/** Sau khi tạo đơn: số phòng trống đã đổi, đọc lại từ đầu. */
export const clearAvailability = () => cache.clear();

export async function searchRooms(from: string, to: string, adults: number, fresh = false): Promise<Availability> {
  const prices = await getPrices();
  const fail = (error: string): Availability => ({ ok: false, error, options: [], priceSource: prices.source });
  const bad = validRange(from, to);
  if (bad) return fail(bad);
  const cfg = await readBluejayConfig();
  if (!cfg.api_key || !cfg.property_id) return fail("Web chưa nối Bluejay");
  const key = `${from}|${to}|${adults}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 60000) return hit.value;
  const list = await fetchRoomTypes(cfg, { property: cfg.property_id, from, to, adult: adults, child: 0, lang: "vi-VN" });
  if (!list) return fail("Chưa xem được lịch Bluejay lúc này");
  const value: Availability = {
    ok: true,
    priceSource: prices.source,
    options: list.map((x) => toOption(x, prices.rows, from, to)).filter((x): x is RoomOption => !!x),
  };
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}
