"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { bookingPath, buildingOfHotel } from "@/lib/useBooking";

// Trang đặt phòng cũ (giá USD, lưu đơn không báo ai) đã thay bằng /dat-phong. Giữ địa chỉ này để link cũ vẫn dùng được.
export default function OldCheckoutPage() {
  const router = useRouter();
  const params = useParams();
  const slug = params?.slug ? String(params.slug) : "";

  useEffect(() => {
    fetch(`/api/properties/by-slug/${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => router.replace(bookingPath(d ? buildingOfHotel({ name: d.name || "", location: d.location || "" })?.code : undefined)))
      .catch(() => router.replace(bookingPath()));
  }, [router, slug]);

  return null;
}
