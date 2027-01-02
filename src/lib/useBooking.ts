"use client";

import { useEffect, useState } from "react";
import { BUILDINGS, Building } from "@/data/nine";

/** link: trang đặt phòng Bluejay (nếu đã cài); auto: web tự tạo đơn trên Bluejay; prices: giá theo Sheet, đồng/đêm [ngày thường, thứ 6 và thứ 7]. */
export interface BookingInfo { link: string; auto: "" | "test" | "on"; prices: Record<string, [number, number][]> }

const initial: BookingInfo = { link: "", auto: "", prices: Object.fromEntries(BUILDINGS.map((b) => [b.code, b.r.map((x) => [x[3] * 1000, x[4] * 1000] as [number, number])])) };
let loading: Promise<BookingInfo> | null = null;

export function useBooking(): BookingInfo {
  const [info, setInfo] = useState(initial);
  useEffect(() => {
    let alive = true;
    if (!loading) {
      loading = fetch("/api/public/booking")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => (d && d.prices ? { link: String(d.link || ""), auto: d.auto === "on" || d.auto === "test" ? d.auto : "", prices: { ...initial.prices, ...d.prices } } : Promise.reject(new Error("no data"))));
      loading.catch(() => { loading = null; });
    }
    loading.then((d) => { if (alive) setInfo(d); }).catch(() => { });
    return () => { alive = false; };
  }, []);
  return info;
}

export const LOCALES: Record<string, string> = { vi: "vi-VN", en: "en-US", ja: "ja-JP", ko: "ko-KR" };
export const vnd = (n: number, language: string) => n.toLocaleString(LOCALES[language] || "vi-VN") + " ₫";
export const buildingOfHotel = (h: { name: string; location: string }): Building | undefined => BUILDINGS.find((b) => b.match.test(`${h.name} ${h.location}`));

const FROM: Record<string, [string, string]> = { vi: ["Từ ", "/đêm"], en: ["From ", "/night"], ja: ["", "〜/泊"], ko: ["", "~/박"] };
/** Giá thấp nhất của tòa theo Sheet, thay cho giá USD cũ trong trang quản trị. */
export function fromPrice(h: { name: string; location: string; price: string }, info: BookingInfo, language: string): string {
  const b = buildingOfHotel(h);
  if (!b) return h.price;
  const [pre, post] = FROM[language] || FROM.vi;
  return pre + vnd(Math.min(...info.prices[b.code].map((p) => p[0])), language) + post;
}
export const bookingPath = (code?: string, room?: number) => "/dat-phong" + (code ? `?toa=${encodeURIComponent(code)}${room ? `&loai=${room}` : ""}` : "");
