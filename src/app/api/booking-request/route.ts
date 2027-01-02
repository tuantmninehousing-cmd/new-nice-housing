import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { BUILDINGS, Q, ROOM_SAMPLE, TY } from "@/data/nine";
import { Availability, searchRooms, validRange } from "@/lib/availability";
import { ADMIN_COOKIE_NAME, verifyAdminToken } from "@/lib/auth";
import { autoBook, autoMode, AutoResult, phoneKey } from "@/lib/autoBooking";
import { readBluejayConfig } from "@/lib/bluejay";
import { readNineConfig, sendTelegram } from "@/lib/nineChat";
import { getPrices, homePrices, Kind, quoteRow } from "@/lib/priceSheet";
import { clientIp, makeLimiter } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const FILE = path.join(process.cwd(), "config", "booking-requests.jsonl");
const allow = makeLimiter(6, 10 * 60 * 1000, 200);
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max) : "");
const vnd = (n: number) => n.toLocaleString("vi-VN") + " đ";
const dmy = (d: string) => d.split("-").reverse().join("/");

/** Bluejay còn mở bán hạng phòng này không, để lễ tân đỡ phải tra. Chờ tối đa 8 giây. */
async function bluejayLine(from: string, to: string, adults: number, building: string, kind: Kind, sample: number): Promise<string> {
  const a = await Promise.race<Availability | null>([searchRooms(from, to, adults).catch(() => null), new Promise((r) => setTimeout(() => r(null), 8000))]);
  if (!a || !a.ok) return "Phòng trống: web chưa xem được Bluejay, lễ tân kiểm tra lịch.";
  const same = a.options.filter((x) => x.building === building && (x.rooms.includes(sample) || (!x.rooms.length && x.kind === kind)));
  const open = same.reduce((n, x) => n + x.available, 0);
  return open > 0 ? `Phòng trống: Bluejay còn mở bán ${open} căn hạng này.` : "Phòng trống: Bluejay không mở bán trực tuyến hạng này trong những ngày trên, lễ tân kiểm tra lịch.";
}

// Khách bấm gửi hai lần, hoặc gửi lại vì mạng chậm: trả lại kết quả của lần đầu, không tạo đơn hay báo nhóm lần nữa.
interface Outcome { status: number; body: Record<string, unknown> }
const sentRecently = new Map<string, { at: number; keepMs: number; result: Promise<Outcome> }>();

// Khách đặt phòng trên web: lưu lại, tự tạo đơn trên Bluejay nếu quản trị đã bật, rồi báo nhóm Telegram lễ tân.
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "bad" }, { status: 400 });
    if (clean(body.website, 10)) return NextResponse.json({ error: "bad" }, { status: 400 }); // ô ẩn, chỉ máy tự động mới điền
    const b = BUILDINGS.find((x) => x.code === body.building);
    const idx = Number(body.room);
    const room = b && Number.isInteger(idx) ? b.r[idx] : undefined;
    const name = clean(body.name, 80);
    const phone = clean(body.phone, 40);
    const email = clean(body.email, 120);
    const note = clean(body.note, 600);
    const guests = Number(body.guests);
    const from = clean(body.from, 10);
    const to = clean(body.to, 10);
    const lang = ["vi", "en", "ja", "ko"].includes(String(body.lang)) ? String(body.lang) : "vi";
    if (!b || !room) return NextResponse.json({ error: "room" }, { status: 400 });
    if (validRange(from, to)) return NextResponse.json({ error: "dates" }, { status: 400 });
    if (!name || phone.replace(/\D/g, "").length < 8) return NextResponse.json({ error: "contact" }, { status: 400 });
    if (!Number.isInteger(guests) || guests < 1 || guests > 12) return NextResponse.json({ error: "guests" }, { status: 400 });
    const mode = autoMode(await readBluejayConfig());
    const token = mode === "test" ? request.cookies.get(ADMIN_COOKIE_NAME)?.value : "";
    const test = !!token && !!verifyAdminToken(token);
    const auto = mode === "on" || test;
    // Bluejay bắt buộc có email. Không bịa email thay khách.
    if (auto && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return NextResponse.json({ error: "email" }, { status: 400 });

    const key = [phoneKey(phone), b.code, idx, from, to, test].join("|");
    sentRecently.forEach((v, k) => { if (Date.now() - v.at > v.keepMs) sentRecently.delete(k); });
    const before = sentRecently.get(key);
    if (before) {
      const same = await before.result;
      return NextResponse.json(same.body, { status: same.status });
    }
    if (!allow(request)) return NextResponse.json({ error: "limited" }, { status: 429 });
    const entry = { at: Date.now(), keepMs: 10 * 60 * 1000, result: handle() };
    sentRecently.set(key, entry);
    const out = await entry.result.catch((e) => { sentRecently.delete(key); throw e; });
    if (out.body.booked || out.body.unsure) entry.keepMs = 24 * 3600 * 1000;
    else if (out.status !== 200) sentRecently.delete(key); // chưa tới được lễ tân: cho khách gửi lại
    return NextResponse.json(out.body, { status: out.status });

    async function handle(): Promise<Outcome> {
      if (!b || !room) throw new Error("room");
      const [weekday, weekend] = homePrices((await getPrices()).rows)[b.code][idx];
      const { nights, total } = quoteRow({ weekday, weekend }, from, to);
      const roomName = `${TY[room[0]][0]} ${room[1]} m²${room[2] ? " (" + Q[room[2]][0] + ")" : ""}`;
      const code = "W" + randomBytes(3).toString("hex").toUpperCase();
      const save = async (row: Record<string, unknown>) => {
        try {
          await fs.mkdir(path.dirname(FILE), { recursive: true });
          await fs.appendFile(FILE, JSON.stringify(row) + "\n", { encoding: "utf-8", mode: 0o600 });
          return true;
        } catch (e) {
          console.error("booking-request save", e);
          return false;
        }
      };
      const saved = await save({ code, at: new Date().toISOString(), building: b.code, room: roomName, from, to, nights: nights.length, guests, total, name, phone, email, note, lang, ...(auto ? { auto: test ? "test" : "on" } : {}) });

      let made: AutoResult | null = null;
      if (auto) {
        made = await autoBook({ ref: code, building: b.code, room: idx, roomName, from, to, guests, name, phone, email, note, quoted: Math.max(0, Number(body?.quoted) || 0), test }, clientIp(request));
        await save({ code, at: new Date().toISOString(), bluejay: made });
      }
      const booked = made?.state === "created";
      const unsure = made?.state === "unknown";
      const free = booked || unsure ? "" : await bluejayLine(from, to, guests, b.code, room[0] as Kind, ROOM_SAMPLE[b.code][idx]);

      const text = [
        ...(test ? ["🧪 ĐƠN THỬ, lễ tân bỏ qua"] : []),
        made?.state === "created" ? `✅ ĐƠN ĐẶT PHÒNG MỚI TỪ WEB #${code}` : unsure ? `❗ ĐƠN TỪ WEB CẦN KIỂM TRA #${code}` : `🛎 YÊU CẦU ĐẶT PHÒNG TỪ WEB #${code}`,
        ...(made?.state === "created" ? [`Mã đơn trên Bluejay: ${made.code}`] : []),
        `Khách: ${name} (${lang})`,
        `Liên hệ: ${phone}${email ? " · " + email : ""}`,
        `Tòa: ${b.name} – ${roomName}`,
        ...(made?.state === "created" ? [`Loại phòng trên Bluejay: ${made.title}`] : []),
        `Nhận ${dmy(from)} – trả ${dmy(to)} (${nights.length} đêm), ${guests} khách`,
        `Tiền phòng theo Sheet giá: ${vnd(total)}, chưa gồm thuế và phí`,
        ...(free ? [free] : []),
        ...(note ? [`Khách ghi: ${note}`] : []),
        "",
        ...(made?.state === "created"
          ? ["Đơn ĐÃ có trên Bluejay, đừng tạo thêm. Khách CHƯA đặt cọc: lễ tân gọi khách xác nhận, khách không nhận thì hủy đơn để mở lại phòng."]
          : made?.state === "unknown"
            ? [`⚠️ Web đã gửi đơn nhưng KHÔNG RÕ Bluejay đã nhận chưa (${made.reason}). Tìm mã ${code} hoặc tên khách trên Bluejay TRƯỚC, không thấy mới tạo đơn.`]
            : [...(made ? [`Web chưa tự tạo đơn: ${made.reason}.`] : []), "⚠️ Đơn này CHƯA có trên Bluejay. Lễ tân gọi khách xác nhận rồi tạo đơn."]),
      ].join("\n");
      const cfg = await readNineConfig();
      let sent = await sendTelegram(cfg, text);
      if (!sent.ok && (booked || unsure)) {
        await new Promise((r) => setTimeout(r, 3000));
        sent = await sendTelegram(cfg, text);
      }
      if (!sent.ok) console.error("booking-request telegram", sent.error, "saved:", saved, code);
      // Đơn đã (hoặc có thể đã) nằm trên Bluejay mà chưa báo được lễ tân: nói khách gọi hotline, không mời gửi lại
      if (booked || unsure) return { status: 200, body: { ok: true, code: made?.state === "created" ? made.code : code, booked, unsure, notified: sent.ok } };
      // Lễ tân chưa nhận được tin thì không báo khách là đã xong: mời khách gọi hotline
      if (!sent.ok) return { status: 503, body: { error: "notify", code } };
      return { status: 200, body: { ok: true, code } };
    }
  } catch (e) {
    console.error("POST /api/booking-request", e);
    return NextResponse.json({ error: "server" }, { status: 500 });
  }
}
