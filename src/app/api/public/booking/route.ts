import { NextRequest, NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, verifyAdminToken } from "@/lib/auth";
import { autoMode } from "@/lib/autoBooking";
import { searchRooms, validRange } from "@/lib/availability";
import { readBluejayConfig } from "@/lib/bluejay";
import { getPrices, homePrices } from "@/lib/priceSheet";
import { makeLimiter } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const allow = makeLimiter(40, 10 * 60 * 1000, 3000);

// Thông tin đặt phòng cho khách xem: link đặt phòng, giá theo Sheet; có ngày và tòa thì thêm tình trạng phòng trên Bluejay.
export async function GET(request: NextRequest) {
  try {
    const q = new URL(request.url).searchParams;
    const from = q.get("from") || "";
    const to = q.get("to") || "";
    if (from || to) {
      const building = q.get("building") || "";
      const bad = validRange(from, to);
      if (bad || !building) return NextResponse.json({ ok: false, error: bad || "Thiếu tòa nhà" }, { status: 400 });
      if (!allow(request)) return NextResponse.json({ ok: false, error: "limited" }, { status: 429 });
      const adults = Math.min(10, Math.max(1, Number(q.get("adults")) || 2));
      const a = await searchRooms(from, to, adults);
      const rooms = a.options.filter((x) => x.building === building).map((x) => ({ kind: x.kind, rooms: x.rooms, open: x.available > 0 }));
      return NextResponse.json({ ok: a.ok, rooms }, { headers: { "Cache-Control": "no-store" } });
    }
    const [cfg, prices] = await Promise.all([readBluejayConfig(), getPrices()]);
    // auto: web tự tạo đơn trên Bluejay. Chế độ thử chỉ có tác dụng với người đang đăng nhập quản trị.
    const mode = autoMode(cfg);
    const token = mode === "test" ? request.cookies.get(ADMIN_COOKIE_NAME)?.value : "";
    const auto = mode === "on" ? "on" : token && verifyAdminToken(token) ? "test" : "";
    return NextResponse.json({ link: auto ? "" : cfg.booking_url || "", auto, prices: homePrices(prices.rows) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("GET /api/public/booking", e);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
