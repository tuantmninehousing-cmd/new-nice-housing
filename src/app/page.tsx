"use client";

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Navbar } from '../components/Layout/Navbar';
import { Footer } from '../components/Layout/Footer';
import { HomeView } from '../views/HomeView/HomeView';
import { ListView } from '../views/ListView/ListView';
import { DetailsView } from '../views/DetailsView/DetailsView';
import { Hotel } from '../types/hotel';
import { propertyToHotel } from '../lib/propertyToHotel';
import { bookingPath, buildingOfHotel, useBooking } from '@/lib/useBooking';

export default function App() {
  const router = useRouter();
  const { link } = useBooking();
  const [view, setView] = useState('home');
  const [activeHotel, setActiveHotel] = useState<Hotel | null>(null);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [hotelsLoading, setHotelsLoading] = useState(true);

  useEffect(() => {
    const titles: Record<string, string> = {
      home: "Nine Housing – Căn hộ Ba Đình, Tây Hồ, Hà Nội | Live your way",
      list: "Danh sách chỗ ở | Nine Housing",
      details: activeHotel ? `${activeHotel.name} | Nine Housing` : "Chi tiết chỗ ở | Nine Housing",
    };
    document.title = titles[view] || "Nine Housing";
  }, [view, activeHotel]);

  useEffect(() => {
    fetch("/api/properties?status=available")
      .then((r) => r.json())
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        setHotels(list.map((p: unknown) => propertyToHotel(p as Parameters<typeof propertyToHotel>[0])));
      })
      .catch(console.error)
      .finally(() => setHotelsLoading(false));
  }, []);

  const goHome = () => { setView('home'); setActiveHotel(null); };
  const goList = () => { setView('list'); setActiveHotel(null); };
  const goDetails = (hotel: Hotel) => { setActiveHotel(hotel); setView('details'); };
  // Có link Bluejay thì mở trang đặt phòng Bluejay, chưa có thì mở trang gửi yêu cầu cho lễ tân
  const goBook = (hotel: Hotel) => {
    if (link) window.open(link, '_blank', 'noopener');
    else router.push(bookingPath(buildingOfHotel(hotel)?.code));
  };

  return (
    <>
      <Navbar view={view} goHome={goHome} goList={goList} />

      <main style={{ minHeight: '80vh' }}>
        {view === 'home' && <HomeView hotels={hotels} loading={hotelsLoading} onNavigateToList={goList} onNavigateToDetails={goDetails} />}
        {view === 'list' && <ListView hotels={hotels} loading={hotelsLoading} onNavigateToDetails={goDetails} onBack={goHome} />}
        {view === 'details' && activeHotel && <DetailsView hotel={activeHotel} onBack={goList} onBook={goBook} onNavigateToDetails={goDetails} />}
      </main>

      <Footer goList={goList} />
    </>
  );
}
