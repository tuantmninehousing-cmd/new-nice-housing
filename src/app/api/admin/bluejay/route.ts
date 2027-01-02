import { NextRequest, NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, verifyAdminToken } from "@/lib/auth";
import { autoMode, checkAll } from "@/lib/autoBooking";
import { validRange } from "@/lib/availability";
import { reloadPrices, sheetCsvUrl } from "@/lib/priceSheet";
import { bluejayRequest, readBluejayConfig, testBluejay, trimForView, writeBluejayConfig } from "@/lib/bluejay";

export const dynamic = "force-dynamic";

function isAdmin(request: NextRequest): boolean {
  const token = request.cookies.get(ADMIN_COOKIE_NAME)?.value;
  return !!token && !!verifyAdminToken(token);
}

// Không trả khóa API hay mật khẩu proxy ra ngoài.
async function publicState() {
  const cfg = await readBluejayConfig();
  let proxyHost = "";
  try {
    if (cfg.proxy_url) proxyHost = new URL(cfg.proxy_url).host;
  } catch { /* bỏ qua */ }
  return { has_api_key: !!cfg.api_key, header_name: cfg.header_name || "", property_id: cfg.property_id || "", booking_url: cfg.booking_url || "", price_sheet_url: cfg.price_sheet_url || "", auto_booking: autoMode(cfg), weak_secret: !process.env.JWT_SECRET, proxy_host: proxyHost };
}

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export async function GET(request: NextRequest) {
  if (!isAdmin(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await publicState());
}

// Các thao tác ở đây chỉ ĐỌC dữ liệu từ Bluejay (không tạo, sửa hay hủy đặt phòng). Đơn chỉ được tạo ở /api/booking-request.
export async function POST(request: NextRequest) {
  if (!isAdmin(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json();
    const action = body.action as string;

    if (action === "save") {
      const patch: Record<string, string> = {};
      if (typeof body.api_key === "string" && body.api_key.trim()) Object.assign(patch, { api_key: body.api_key, base_url: "", header_name: "" }); // để trống = giữ khóa cũ; đổi khóa thì phải kiểm tra kết nối lại
      if (typeof body.property_id === "string") patch.property_id = body.property_id.replace(/[^0-9]/g, "");
      if (typeof body.proxy_url === "string" && body.proxy_url.trim()) patch.proxy_url = body.proxy_url;
      if (body.clear_proxy === true) patch.proxy_url = "";
      if (typeof body.booking_url === "string") {
        const link = body.booking_url.trim();
        if (link && !/^https:\/\/[^\s"'<>]+$/i.test(link)) return NextResponse.json({ ok: false, error: "Link đặt phòng phải bắt đầu bằng https://" });
        patch.booking_url = link;
      }
      if (typeof body.price_sheet_url === "string") {
        const link = body.price_sheet_url.trim();
        if (link && !sheetCsvUrl(link)) return NextResponse.json({ ok: false, error: "Link Sheet báo giá phải là link docs.google.com/spreadsheets" });
        patch.price_sheet_url = link;
      }
      await writeBluejayConfig(patch);
      if ("price_sheet_url" in patch) await reloadPrices();
      return NextResponse.json({ ok: true, state: await publicState() });
    }

    const cfg = await readBluejayConfig();

    // Công tắc tự tạo đơn. Bật rồi thì đơn khách đặt được tạo thật trên Bluejay.
    if (action === "auto") {
      const mode = body.mode;
      if (mode !== "on" && mode !== "test" && mode !== "off") return NextResponse.json({ ok: false, error: "Chế độ không hợp lệ" });
      if (mode !== "off") {
        if (!cfg.api_key || !cfg.property_id || !cfg.base_url) return NextResponse.json({ ok: false, error: "Cần lưu khóa API, mã cơ sở và bấm Kiểm tra kết nối thành công trước" });
        if (!process.env.JWT_SECRET) return NextResponse.json({ ok: false, error: "Trang quản trị chưa được khóa chặt, cần chạy lệnh cập nhật web mới trước" });
      }
      await writeBluejayConfig({ auto_booking: mode });
      return NextResponse.json({ ok: true, state: await publicState() });
    }

    if (action === "auto_check") {
      const bad = validRange(body.from, body.to);
      if (bad) return NextResponse.json({ ok: false, error: bad });
      const r = await checkAll(body.from, body.to, Math.min(8, Math.max(1, Number(body.adult) || 2)));
      return NextResponse.json({ ok: r.ready > 0, error: r.ready ? "" : "chưa có hạng phòng nào web tự tạo đơn được", data: r.lines });
    }

    if (action === "test") {
      const r = await testBluejay(cfg);
      return NextResponse.json({ ok: r.ok, error: r.error, header: r.header, tried: r.tried, data: trimForView(r.data), state: await publicState() });
    }

    if (action === "prices") {
      const p = await reloadPrices();
      const names: Record<string, string> = { sheet: "Sheet báo giá", cache: "bản đọc Sheet gần nhất", static: "bảng giá có sẵn trong web" };
      return NextResponse.json({ ok: p.source === "sheet", error: p.source === "sheet" ? "" : `chưa đọc được Sheet, đang dùng ${names[p.source]}`, data: p.rows.map((x) => `${x.building} ${x.rooms.join("/") || "tầng " + x.floors.join("/")} ${x.label} ${x.area}: ${x.weekday} / ${x.weekend}`) });
    }

    if (action === "roomtypes") {
      const r = await bluejayRequest(cfg, "/roomtypes", { query: { property: cfg.property_id, lang: "vi-VN", limit: 100 } });
      return NextResponse.json({ ok: r.ok, status: r.status, error: r.error, data: trimForView(r.json), text: r.json ? "" : r.text.slice(0, 500) });
    }

    if (action === "search") {
      if (!isDate(body.from) || !isDate(body.to)) return NextResponse.json({ ok: false, error: "Ngày không hợp lệ" });
      const r = await bluejayRequest(cfg, "/search-roomtypes", {
        query: { property: cfg.property_id, from: body.from, to: body.to, adult: Number(body.adult) || 2, child: 0, lang: "vi-VN", limit: 100 },
      });
      return NextResponse.json({ ok: r.ok, status: r.status, error: r.error, data: trimForView(r.json), text: r.json ? "" : r.text.slice(0, 500) });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    console.error("POST /api/admin/bluejay", e);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
