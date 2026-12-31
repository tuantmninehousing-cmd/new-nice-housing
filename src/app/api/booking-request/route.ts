import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { BUILDINGS, Q, ROOM_SAMPLE, TY } from "@/data/nine";
import { Availability, searchRooms, validRange } from "@/lib/availability";
import { readNineConfig, sendTelegram } from "@/lib/nineChat";
import { getPrices, homePrices, Kind, quoteRow } from "@/lib/priceSheet";
import { makeLimiter } from "@/lib/rateLimit";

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

// Khách gửi yêu cầu đặt phòng trên web: lưu lại và báo ngay vào nhóm Telegram lễ tân. Không tạo đơn trên Bluejay.
export async function POST(request: Request) {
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
    if (!allow(request)) return NextResponse.json({ error: "limited" }, { status: 429 });

    const [weekday, weekend] = homePrices((await getPrices()).rows)[b.code][idx];
    const { nights, total } = quoteRow({ weekday, weekend }, from, to);
    const roomName = `${TY[room[0]][0]} ${room[1]} m²${room[2] ? " (" + Q[room[2]][0] + ")" : ""}`;
    const code = "W" + randomBytes(3).toString("hex").toUpperCase();
    const free = await bluejayLine(from, to, guests, b.code, room[0] as Kind, ROOM_SAMPLE[b.code][idx]);

    let saved = false;
    try {
      await fs.mkdir(path.dirname(FILE), { recursive: true });
      await fs.appendFile(FILE, JSON.stringify({ code, at: new Date().toISOString(), building: b.code, room: roomName, from, to, nights: nights.length, guests, total, name, phone, email, note, lang }) + "\n", { encoding: "utf-8", mode: 0o600 });
      saved = true;
    } catch (e) {
      console.error("booking-request save", e);
    }

    const text = [
      `🛎 YÊU CẦU ĐẶT PHÒNG TỪ WEB #${code}`,
      `Khách: ${name} (${lang})`,
      `Liên hệ: ${phone}${email ? " · " + email : ""}`,
      `Tòa: ${b.name} – ${roomName}`,
      `Nhận ${dmy(from)} – trả ${dmy(to)} (${nights.length} đêm), ${guests} khách`,
      `Tiền phòng theo Sheet giá: ${vnd(total)}, chưa gồm thuế và phí`,
      free,
      ...(note ? [`Khách ghi: ${note}`] : []),
      "",
      "⚠️ Đơn này CHƯA có trên Bluejay. Lễ tân gọi khách xác nhận rồi tạo đơn.",
    ].join("\n");
    const sent = await sendTelegram(await readNineConfig(), text);
    if (!sent.ok) console.error("booking-request telegram", sent.error, "saved:", saved);
    // Lễ tân chưa nhận được tin thì không báo khách là đã xong: mời khách gọi hotline
    if (!sent.ok) return NextResponse.json({ error: "notify", code }, { status: 503 });
    return NextResponse.json({ ok: true, code });
  } catch (e) {
    console.error("POST /api/booking-request", e);
    return NextResponse.json({ error: "server" }, { status: 500 });
  }
}
