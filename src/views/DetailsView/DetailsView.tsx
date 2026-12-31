"use client";

import React, { useState, useEffect } from 'react';
import { Hotel } from '../../types/hotel';
import { useLanguage } from '@/context/LanguageContext';
import { fromPrice, useBooking } from '@/lib/useBooking';

interface DetailsViewProps {
    hotel: Hotel;
    onBack: () => void;
    onBook: (hotel: Hotel) => void;
    onNavigateToDetails: (hotel: Hotel) => void;
}

export const DetailsView: React.FC<DetailsViewProps> = ({ hotel, onBack, onBook, onNavigateToDetails }) => {
    const { t, language } = useLanguage();
    const booking = useBooking();
    const [activeImg, setActiveImg] = useState(0);
    const [isFav, setIsFav] = useState(false);

    useEffect(() => { window.scrollTo(0, 0); }, [hotel]);

    return (
        <div className="details-page page-transition">
            <div className="breadcrumb"><span onClick={onBack} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onBack()}>{t('details.back_to_list')}</span> <i className="fa-solid fa-chevron-right" style={{ fontSize: '10px' }} aria-hidden></i> <strong style={{ color: 'var(--black)' }}>{hotel.name}</strong></div>
            <div className="details-header">
                <div className="details-title">
                    {hotel.badge && <div className="card-badge" style={{ marginBottom: '8px' }}><i className="fa-solid fa-bolt"></i> {hotel.badge}</div>}
                    <h1>{hotel.name}</h1>
                    <div className="details-meta">
                        <div className="meta-item"><i className="fa-solid fa-location-dot"></i> {hotel.location}</div>
                        {/* <div className="meta-item"><i className="fa-solid fa-star" style={{ color: 'var(--gold)' }}></i> <strong>{hotel.rating}</strong> ({hotel.reviews} {t('details.reviews')})</div>
                        <div className="meta-item"><i className="fa-solid fa-eye" style={{ color: 'var(--mid)' }}></i> <strong>{hotel.views}</strong> {t('details.views')}</div> */}
                    </div>
                </div>
            </div>

            <div className="slider-container">
                <div className="slider-main">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={hotel.images[activeImg] || hotel.image} alt="main" />
                    <button
                        type="button"
                        className={`details-heart ${isFav ? 'active' : ''}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsFav(!isFav);
                        }}
                        aria-label={isFav ? t('common.unsaved') : t('common.saved')}
                    >
                        <i className={`${isFav ? 'fa-solid' : 'fa-regular'} fa-heart`}></i>
                    </button>
                </div>
                <div className="slider-thumbs">
                    {hotel.images.map((img, idx) => (
                        <div key={idx} className={`thumb ${idx === activeImg ? 'active' : ''}`} onClick={() => setActiveImg(idx)}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={img} alt="thumb" />
                        </div>
                    ))}
                </div>
            </div>

            <div className="details-grid">
                <div className="details-left">
                    <div className="details-content">
                        <h3>{t('details.apartment_info')}</h3>
                        <div className="specs-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px' }}>
                            <div className="spec-item"><span className="spec-label">{t('details.bedrooms')}</span><span className="spec-value"><i className="fa-solid fa-bed"></i> {hotel.specs?.bedrooms ?? 0}</span></div>
                            <div className="spec-item"><span className="spec-label">{t('details.bathrooms')}</span><span className="spec-value"><i className="fa-solid fa-bath"></i> {hotel.specs?.bathrooms ?? 0}</span></div>
                            <div className="spec-item"><span className="spec-label">{t('details.area_label')}</span><span className="spec-value"><i className="fa-solid fa-ruler-combined"></i> {hotel.specs?.area ?? 0} {t('details.area')}</span></div>
                        </div>
                        <h3>{t('details.description')}</h3>
                        <div className="details-desc" style={{ whiteSpace: 'pre-line' }}>{hotel.description}</div>
                        <h3>{t('list.amenities')}</h3>
                        <div className="amenities-list" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                            {hotel.amenities?.map((am, idx) => (
                                <div key={idx} className="amenity-detail" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <div className="amenity-icon" style={{ color: 'var(--gold)' }}><i className="fa-solid fa-check"></i></div>
                                    <span style={{ textTransform: 'capitalize' }}>{t(`amenities.${am}`)}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="details-right">
                    <div className="booking-sidebar">
                        <div className="booking-price-big">{fromPrice(hotel, booking, language)}</div>
                        <button
                            className="btn-book"
                            style={{ marginTop: '24px' }}
                            onClick={() => onBook(hotel)}
                        >
                            <i className="fa-solid fa-wand-magic-sparkles"></i> {t('common.book_now')}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
