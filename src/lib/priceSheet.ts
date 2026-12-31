// Giá ngắn hạn: đọc thẳng từ Google Sheet báo giá (chỉ đọc). Link Sheet cài ở trang quản trị, mục Bluejay; không ghi link trong mã nguồn vì mã nguồn công khai.
// Anh Tuấn sửa giá trên Sheet thì web và Nine dùng giá mới sau tối đa 10 phút. Không đọc được Sheet thì dùng bản đọc gần nhất,
// chưa từng đọc được thì dùng bảng giá có sẵn trong src/data/nine.ts.
import fs from "fs/promises";
import path from "path";
import { BUILDINGS, ROOM_SAMPLE } from "@/data/nine";
import { readBluejayConfig } from "@/lib/bluejay";

const CACHE_FILE = path.join(process.cwd(), "config", "price-sheet-cache.json");
const TTL_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;

export type Kind = "st" | "b1" | "b2" | "b3";
export interface PriceRow {
  building: string; // mã tòa theo nine.ts, ví dụ 33ĐT
  rooms: number[]; // số căn, ví dụ [202, 302]
  floors: number[]; // dùng cho tòa ghi theo tầng (24KM)
  kind: Kind | "";
  label: string;
  area: string;
  weekday: number; // đồng/đêm
  weekend: number; // đồng/đêm, đêm thứ 6 và thứ 7
}
export interface PriceList { rows: PriceRow[]; source: "sheet" | "cache" | "static"; readAt: number }

const strip = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "D").toUpperCase();

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function kindOf(text: string): Kind | "" {
  const s = strip(text);
  if (/3\s*N/.test(s)) return "b3";
  if (/2\s*N/.test(s)) return "b2";
  if (/1\s*N/.test(s)) return "b1";
  if (/STU/.test(s)) return "st";
  return "";
}

/** Nhận mã tòa trong tên (Sheet hoặc Bluejay, cả kiểu tên cũ "33.92 Đ.T" lẫn kiểu mới "33ĐT"). */
export function buildingOf(text: string): string {
  const s = strip(text);
  for (const b of BUILDINGS) {
    const code = strip(b.code);
    const m = code.match(/^(.*?)([A-Z]+)$/);
    if (m && new RegExp(`(^|[^A-Z0-9./])${m[1]}\\s*${m[2]}(?![A-Z0-9])`).test(s)) return b.code;
  }
  const old: [RegExp, string][] = [
    [/A10[./]19/, "A10KM"], [/33[./]92/, "33ĐT"], [/2A[./]92/, "92ĐT"], [/(^|[^0-9])22[./]2[./]535/, "22KM"], [/(^|[^0-9])24[./]2[./]535/, "24KM"],
    [/B3[./]535/, "B3KM"], [/42[./]290/, "290KM"], [/83A?[./]279/, "279ĐC"], [/(^|[^0-9])6[./]90/, "90ĐB"], [/16[./]49/, "16LL"], [/(^|[^0-9])6[./]60/, "60LL"], [/136\s*(VU MIEN|V[./ ]*M)/, "136VM"],
  ];
  return old.find(([re]) => re.test(s))?.[1] || "";
}

const moneyOf = (s: string | undefined) => {
  const n = Number((s || "").replace(/[^\d]/g, ""));
  return n >= 100000 ? n : 0;
};

export function parsePriceRows(table: string[][]): PriceRow[] {
  const out: PriceRow[] = [];
  let building = "";
  let prev: PriceRow | null = null;
  for (const r of table) {
    const head = buildingOf(r[0] || "");
    if (head) { building = head; prev = null; }
    const name = (r[2] || "").trim();
    const floors = Array.from(strip(name).matchAll(/TANG\s*(\d{1,2})/g), (m) => Number(m[1]));
    const isRooms = /^\d{3,4}P?(\s*[\/,]\s*\d{3,4}P?)*\s*(\(.*\))?$/i.test(name);
    if (!building || (!isRooms && !floors.length)) continue;
    const rooms = isRooms ? Array.from(new Set(Array.from(name.replace(/\(.*\)/, "").matchAll(/\d{3,4}/g), (m) => Number(m[0])))) : [];
    const label = (r[3] || "").trim();
    if (/EXTRA BED/i.test(label)) continue; // giường phụ: lễ tân báo giá
    let row: PriceRow = { building, rooms, floors, kind: kindOf(label), label, area: (r[4] || "").trim(), weekday: moneyOf(r[5]), weekend: moneyOf(r[6]) };
    if (!row.weekday) {
      // Dãy để trống giá (33ĐT dãy 01, dãy 04): cùng giá với dòng ngay trên, theo lời anh Tuấn
      if (label || !prev) continue;
      row = { ...prev, rooms, floors };
    }
    if (!row.weekend) row.weekend = row.weekday;
    out.push(row);
    prev = row;
  }
  return out;
}

const hasRoom = (row: PriceRow, room: number) => row.rooms.includes(room) || row.floors.includes(Math.floor(room / 100));

/** Các dòng giá khớp một loại phòng. Có số căn thì so theo căn, không có thì theo hạng phòng của tòa. */
export function matchRows(rows: PriceRow[], building: string, kind: Kind | "", rooms: number[]): PriceRow[] {
  let list = rows.filter((x) => x.building === building);
  if (kind) list = list.filter((x) => !x.kind || x.kind === kind);
  if (rooms.length) list = list.filter((x) => rooms.some((n) => hasRoom(x, n)));
  return list;
}

/** Các đêm ở từ ngày nhận tới trước ngày trả (yyyy-mm-dd). */
export function nightsOf(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(to + "T00:00:00Z");
  for (let t = Date.parse(from + "T00:00:00Z"); t < end && out.length < 400; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
export const isWeekendNight = (d: string) => [5, 6].includes(new Date(d + "T00:00:00Z").getUTCDay());

export function quoteRow(row: { weekday: number; weekend: number }, from: string, to: string) {
  const nights = nightsOf(from, to).map((night) => ({ night, price: isWeekendNight(night) ? row.weekend : row.weekday }));
  return { nights, total: nights.reduce((a, n) => a + n.price, 0) };
}

export function staticRows(): PriceRow[] {
  return BUILDINGS.flatMap((b) =>
    b.r.map((x, i): PriceRow => ({ building: b.code, rooms: [ROOM_SAMPLE[b.code][i]], floors: [], kind: x[0] as Kind, label: "", area: `${x[1]}m2`, weekday: x[3] * 1000, weekend: x[4] * 1000 }))
  );
}

/** Đổi link Sheet anh Tuấn dán (…/spreadsheets/d/<mã>/edit?gid=…) thành link đọc dạng bảng. Trả "" nếu không phải link Google Sheet. */
export function sheetCsvUrl(link: string): string {
  const id = link.match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,})/)?.[1];
  const gid = link.match(/[?#&]gid=(\d+)/)?.[1];
  return id ? `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&headers=0${gid ? `&gid=${gid}` : ""}` : "";
}

let memory: PriceList | null = null;
let lastTry = 0;
let running: Promise<PriceList> | null = null;

async function refresh(): Promise<PriceList> {
  lastTry = Date.now();
  try {
    const url = sheetCsvUrl((await readBluejayConfig()).price_sheet_url || "");
    if (!url) throw new Error("chưa cài link Sheet báo giá");
    const res = await fetch(url, { signal: AbortSignal.timeout(12000), cache: "no-store" });
    const text = await res.text();
    const rows = res.ok ? parsePriceRows(parseCsv(text)) : [];
    // Đủ 12 tòa mới tin, tránh dùng bản đọc dở hoặc trang đăng nhập
    if (new Set(rows.map((r) => r.building)).size === BUILDINGS.length) {
      memory = { rows, source: "sheet", readAt: Date.now() };
      await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
      await fs.writeFile(CACHE_FILE, JSON.stringify(memory), "utf-8");
      return memory;
    }
    console.error("priceSheet: đọc Sheet không đủ tòa, mã", res.status, "số dòng", rows.length);
  } catch (e) {
    console.error("priceSheet", e instanceof Error ? e.message : e);
  }
  if (memory) return memory;
  try {
    memory = { ...(JSON.parse(await fs.readFile(CACHE_FILE, "utf-8")) as PriceList), source: "cache" };
  } catch {
    memory = { rows: staticRows(), source: "static", readAt: 0 };
  }
  return memory;
}

/** Đọc lại Sheet ngay (sau khi đổi link hoặc khi bấm kiểm tra ở trang quản trị). */
export async function reloadPrices(): Promise<PriceList> {
  memory = null;
  lastTry = 0;
  return getPrices();
}

export async function getPrices(): Promise<PriceList> {
  const now = Date.now();
  if (memory && memory.source === "sheet" && now - memory.readAt < TTL_MS) return memory;
  if (memory && now - lastTry < RETRY_MS) return memory;
  if (!running) running = refresh().finally(() => { running = null; });
  return running;
}

/** Giá theo đúng thứ tự hạng phòng ở trang chủ: { "A10KM": [[650000, 650000], ...] }. */
export function homePrices(rows: PriceRow[]): Record<string, [number, number][]> {
  const out: Record<string, [number, number][]> = {};
  BUILDINGS.forEach((b) => {
    out[b.code] = b.r.map((x, i) => {
      const m = matchRows(rows, b.code, x[0] as Kind, [ROOM_SAMPLE[b.code][i]])[0];
      return m ? [m.weekday, m.weekend] : [x[3] * 1000, x[4] * 1000];
    });
  });
  return out;
}
