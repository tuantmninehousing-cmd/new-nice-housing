"use client";

import React, { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Navbar } from "@/components/Layout/Navbar";
import { Footer } from "@/components/Layout/Footer";
import { BookingView } from "@/views/BookingView/BookingView";

function Booking() {
  const params = useSearchParams();
  return <BookingView code={params.get("toa") || undefined} room={Number(params.get("loai")) || 0} />;
}

export default function BookingPage() {
  const router = useRouter();
  const goList = () => router.push("/apartment");
  return (
    <>
      <Navbar view="booking" goHome={() => router.push("/")} goList={goList} />
      <main style={{ minHeight: "80vh" }}>
        <Suspense fallback={null}><Booking /></Suspense>
      </main>
      <Footer goList={goList} />
    </>
  );
}
