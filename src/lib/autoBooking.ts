// Web tự tạo đơn trên Bluejay khi khách đặt phòng. Mặc định TẮT; bật ở trang quản trị, mục Bluejay.
// Nguyên tắc: chỉ gửi lệnh tạo đơn MỘT lần. Không rõ Bluejay đã nhận chưa thì báo lễ tân kiểm tra, không tự gửi lại để tránh tạo trùng.
import fs from "fs/promises";
import path from "path";
import { createHash } from "crypto";
import { BUILDINGS, ROOM_SAMPLE } from "@/data/nine";
import { clearAvailability, RoomOption, RoomRate, searchRooms, vnToday } from "@/lib/availability";
import { BluejayConfig, BluejayResult, bluejayRequest, readBluejayConfig } from "@/lib/bluejay";
import { getPrices, homePrices, quoteRow } from "@/lib/priceSheet";

export type AutoMode = "off" | "test" | "on"; // test = chỉ người đang đăng nhập quản trị đặt thì web mới tạo đơn
export const LIMITS = { nights: 14, daysAhead: 120, perPerson: 2, perIp: 3, perDay: 20 };
const DAY_MS = 86400000;
const FILE = path.join(process.cwd(), "config", "auto-bookings.json");

/** Chế độ đang có hiệu lực: thiếu khóa, mã cơ sở hoặc chưa kiểm tra kết nối thì coi như tắt. */
export function autoMode(cfg: BluejayConfig): AutoMode {
  if (!cfg.api_key || !cfg.property_id || !cfg.base_url) return "off";
  return cfg.auto_booking === "on" || cfg.auto_booking === "test" ? cfg.auto_booking : "off";
}

export interface BookingInput {
  ref: string; // mã của web, gửi kèm sang Bluejay để lễ tân tìm
  building: string;
  room: number; // thứ tự hạng phòng ở trang chủ
  roomName: string;
  from: string;
  to: string;
  guests: number;
  name: string;
  phone: string;
  email: string;
  note: string;
  quoted: number; // tổng tiền khách đang thấy, 0 = không rõ
  test: boolean;
}
export type AutoResult =
  | { state: "created"; code: string; title: string; total: number; listed: number }
  | { state: "none"; reason: string }
  | { state: "unknown"; reason: string };

interface Plan { ok: true; option: RoomOption; rate: RoomRate; nights: { night: string; price: number }[]; total: number }
type PlanResult = Plan | { ok: false; reason: string };

/** Chọn loại phòng và gói giá trên Bluejay cho hạng phòng khách chọn. Chỉ đọc. Không chắc chắn thì không chọn, để lễ tân xử lý. */
export async function planBooking(x: Pick<BookingInput, "building" | "room" | "from" | "to" | "guests" | "quoted">, fresh = true): Promise<PlanResult> {
  const no = (reason: string): PlanResult => ({ ok: false, reason });
  const b = BUILDINGS.find((y) => y.code === x.building);
  if (!b || !b.r[x.room]) return no("không rõ hạng phòng");
  const prices = await getPrices();
  if (prices.source === "static") return no("web chưa đọc được Sheet giá");
  const [weekday, weekend] = homePrices(prices.rows)[b.code][x.room];
  const { nights, total } = quoteRow({ weekday, weekend }, x.from, x.to);
  if (nights.length > LIMITS.nights) return no(`ở quá ${LIMITS.nights} đêm`);
  if (Date.parse(x.from) - Date.parse(vnToday()) > LIMITS.daysAhead * DAY_MS) return no(`đặt trước quá ${LIMITS.daysAhead} ngày`);
  if (x.quoted && x.quoted !== total) return no(`giá trên Sheet vừa đổi, khách đang thấy ${x.quoted.toLocaleString("vi-VN")} đ`);

  const a = await searchRooms(x.from, x.to, x.guests, fresh);
  if (!a.ok) return no("chưa xem được phòng trống trên Bluejay");
  const sample = ROOM_SAMPLE[b.code][x.room];
  const same = a.options.filter((o) => o.id > 0 && o.building === b.code && (o.rooms.includes(sample) || (!o.rooms.length && o.kind === b.r[x.room][0])));
  const open = same.filter((o) => o.available > 0);
  if (!open.length) return no("Bluejay không mở bán trực tuyến hạng này trong những ngày trên");
  const roomy = open.filter((o) => !o.maxGuests || o.maxGuests >= x.guests);
  if (!roomy.length) return no("số khách vượt mức của hạng phòng này");
  // Loại phòng trên Bluejay gộp nhiều mức giá thì web không biết khách được căn nào
  const priced = roomy.filter((o) => o.total === total && o.totalMax === total);
  if (!priced.length) return no("giá theo Sheet của loại phòng trên Bluejay không khớp với hạng khách chọn");
  const choices = priced.flatMap((option) => option.rates.filter((r) => !r.maxGuests || r.maxGuests >= x.guests).map((rate) => ({ option, rate })));
  if (!choices.length) return no(priced.some((o) => o.rates.length) ? "số khách vượt mức của gói giá trên Bluejay" : "loại phòng này chưa có gói giá bán online trên Bluejay");
  // Ưu tiên gói không kèm bữa ăn, vì giá Sheet là giá phòng
  const meals = (r: RoomRate) => Number(r.meals.breakfast) + Number(r.meals.lunch) + Number(r.meals.dinner);
  choices.sort((p, q) => meals(p.rate) - meals(q.rate));
  if (meals(choices[0].rate)) return no("gói giá trên Bluejay có kèm bữa ăn, giá Sheet thì không");
  return { ok: true, ...choices[0], nights, total };
}

export function bookingBody(propertyId: string, x: BookingInput, p: Plan) {
  const note = [
    x.test ? "ĐƠN THỬ, KHÔNG PHẢI KHÁCH THẬT." : "",
    `Khách đặt trên ninehousing.com, mã ${x.ref}: ${x.roomName}. Giá theo Sheet báo giá, chưa gồm thuế và phí. Khách chưa đặt cọc.`,
    x.note ? `Khách ghi: ${x.note}` : "",
  ].filter(Boolean).join(" ");
  return {
    property_id: Number(propertyId),
    customer: { customer_name: x.name, customer_email: x.email, customer_phone: x.phone },
    check_in: x.from,
    check_out: x.to,
    arrival: p.rate.arrival,
    departure: p.rate.departure,
    channel: "BEL",
    reference_code: x.ref,
    rooms: [
      {
        amount: p.total,
        quantity: 1,
        total: p.total,
        room_type_id: p.option.id,
        guests: [{ guest_name: x.name, guest_email: x.email, guest_phone: x.phone, primary: true }],
        rateplan: { rate_plan_id: p.rate.id, occ_adult: x.guests, occ_child: 0, meal_plans: p.rate.meals },
        price_in_day: p.nights.map((n) => ({ night: n.night, amount: n.price, pre_discount_price: n.price })),
      },
    ],
    extra_services: null,
    discounts: null,
    services_price: 0,
    total: p.total,
    grand_total: p.total,
    discount: 0,
    currency: "VND",
    note,
  };
}

/** Tìm { id, code } của đơn trong câu trả lời, Bluejay có thể bọc trong data / attributes / booking. */
function findBooking(json: unknown, depth = 0): string {
  if (depth > 5 || !json || typeof json !== "object") return "";
  const o = json as Record<string, unknown>;
  if (o.id && o.code && typeof o.code !== "object") return String(o.code);
  for (const v of Object.values(o)) { const r = findBooking(v, depth + 1); if (r) return r; }
  return "";
}

/** Đọc câu trả lời của Bluejay: đã tạo, chắc chắn chưa tạo, hay không rõ. */
export function readCreateResult(r: BluejayResult): { state: "created"; code: string } | { state: "none" | "unknown"; reason: string } {
  const code = r.ok ? findBooking(r.json) : "";
  if (code) return { state: "created", code };
  const detail = (r.error || "").slice(0, 160);
  // Bluejay từ chối rõ ràng: sai dữ liệu, sai khóa, bị chặn
  const refused = (r.status >= 400 && r.status < 500 && ![408, 409, 425, 499].includes(r.status)) || (r.status >= 200 && r.status < 300 && !r.ok);
  if (refused) return { state: "none", reason: `Bluejay từ chối tạo đơn (mã ${r.status}${detail ? ": " + detail : ""})` };
  return { state: "unknown", reason: r.status ? `Bluejay trả lời không rõ (mã ${r.status}${detail ? ": " + detail : ""})` : `mất kết nối khi đang gửi đơn${detail ? " (" + detail + ")" : ""}` };
}

// ---- Sổ các đơn web đã gửi trong 24 giờ, để chặn đặt trùng và đơn ảo. Số điện thoại, email, địa chỉ mạng chỉ lưu dạng mã băm.
interface Entry { at: number; who: string[]; ip: string; key: string; state: "sending" | AutoResult["state"] }
let entries: Entry[] | null = null;
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);
export const phoneKey = (phone: string) => phone.replace(/\D/g, "").replace(/^(0084|84|0)/, "");

async function recent(): Promise<Entry[]> {
  if (!entries) {
    try { entries = JSON.parse(await fs.readFile(FILE, "utf-8")) as Entry[]; } catch { entries = []; }
  }
  entries = entries.filter((e) => Date.now() - e.at < DAY_MS);
  return entries;
}

async function bookNow(x: BookingInput, ip: string): Promise<AutoResult> {
  const plan = await planBooking(x);
  if (!plan.ok) return { state: "none", reason: plan.reason };
  const cfg = await readBluejayConfig();
  // Anh vừa tắt trong lúc khách gửi thì dừng
  const mode = autoMode(cfg);
  if (mode === "off" || (mode === "test" && !x.test)) return { state: "none", reason: "chế độ tự tạo đơn đang tắt" };

  const list = await recent();
  const who = [hash("p" + phoneKey(x.phone)), hash("e" + x.email.toLowerCase())];
  const from = hash("i" + ip);
  const key = hash([phoneKey(x.phone), x.building, x.room, x.from, x.to, x.test].join("|"));
  // Đơn giống hệt đã tạo, hoặc đã gửi mà không rõ kết quả (kể cả khi web khởi động lại giữa chừng)
  if (list.some((e) => e.key === key && e.state !== "none")) return { state: "unknown", reason: "khách này đã gửi một đơn giống hệt trong 24 giờ qua, web không gửi lại" };
  if (!x.test) {
    if (list.length >= LIMITS.perDay) return { state: "none", reason: `web đã tự tạo ${LIMITS.perDay} đơn trong 24 giờ, mức tối đa` };
    if (list.filter((e) => e.who.some((w) => who.includes(w))).length >= LIMITS.perPerson || list.filter((e) => e.ip === from).length >= LIMITS.perIp) return { state: "none", reason: "khách này đã đặt nhiều đơn trong 24 giờ, cần gọi xác nhận" };
  }
  // Ghi sổ TRƯỚC khi gửi. Không ghi được thì không gửi, vì sẽ mất khả năng chặn đơn ảo.
  const entry: Entry = { at: Date.now(), who, ip: from, key, state: "sending" };
  const save = async () => {
    await fs.mkdir(path.dirname(FILE), { recursive: true });
    await fs.writeFile(FILE, JSON.stringify([...list, entry]), { encoding: "utf-8", mode: 0o600 });
  };
  try {
    await save();
  } catch (e) {
    console.error("auto-booking save", e);
    return { state: "none", reason: "máy chủ web không ghi được sổ đơn" };
  }
  const r = await bluejayRequest(cfg, "/booking/create", { method: "POST", body: bookingBody(cfg.property_id || "", x, plan), timeoutMs: 30000 });
  clearAvailability();
  const done = readCreateResult(r);
  entry.state = done.state;
  await save().catch((e) => console.error("auto-booking save", e));
  list.push(entry);
  console.log("auto-booking", x.ref, done.state, r.status, done.state === "created" ? done.code : done.reason);
  return done.state === "created" ? { ...done, title: plan.option.title, total: plan.total, listed: plan.rate.total } : done;
}

// Xử lý lần lượt từng đơn, để hai khách không cùng giành căn cuối
let queue: Promise<unknown> = Promise.resolve();
export function autoBook(x: BookingInput, ip: string): Promise<AutoResult> {
  const run = queue.then(() => bookNow(x, ip)).catch((e): AutoResult => {
    console.error("auto-booking", e);
    return { state: "unknown", reason: "web gặp lỗi khi đang xử lý" };
  });
  queue = run;
  return run;
}

/** Với ngày cho trước, hạng phòng nào trên web tự tạo đơn được, hạng nào không và vì sao. Chỉ đọc, không tạo đơn. */
export async function checkAll(from: string, to: string, guests: number): Promise<{ ready: number; lines: string[] }> {
  let ready = 0;
  const lines: string[] = [];
  for (const b of BUILDINGS) {
    for (let room = 0; room < b.r.length; room++) {
      const p = await planBooking({ building: b.code, room, from, to, guests, quoted: 0 }, false);
      const name = `${b.name}, căn mẫu ${ROOM_SAMPLE[b.code][room]}, ${b.r[room][1]} m²`;
      if (p.ok) ready++;
      lines.push(p.ok ? `ĐƯỢC  ${name}: ${p.total.toLocaleString("vi-VN")} đ theo Sheet, Bluejay đang bán ${p.rate.total.toLocaleString("vi-VN")} đ → ${p.option.title}, gói ${p.rate.title}` : `CHƯA  ${name}: ${p.reason}`);
    }
  }
  return { ready, lines };
}
