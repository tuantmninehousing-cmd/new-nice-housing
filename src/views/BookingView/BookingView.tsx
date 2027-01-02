"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { BUILDINGS, HOME_TEXT, LANGS, Q, ROOM_SAMPLE, TY } from '@/data/nine';
import { HOTLINE, HOTLINE_TEL } from '@/components/Layout/Navbar';
import { useBooking, vnd } from '@/lib/useBooking';

// Chữ của trang đặt phòng, thứ tự vi, en, ja, ko
const TX = {
    title: ['Gửi yêu cầu đặt phòng', 'Send a booking request', '予約リクエスト', '예약 요청'],
    lead: [
        'Điền ngày ở và cách liên hệ. Lễ tân Nine Housing nhận được ngay, kiểm tra phòng trống rồi xác nhận với bạn.',
        'Tell us your dates and how to reach you. Our front desk receives it right away, checks availability and confirms with you.',
        '日程とご連絡先をご入力ください。スタッフがすぐに受け取り、空室を確認してご連絡します。',
        '날짜와 연락처를 입력해 주세요. 프런트에서 바로 받아 빈 객실을 확인한 뒤 연락드립니다.',
    ],
    titleAuto: ['Đặt phòng trực tiếp', 'Book directly', '直接予約', '바로 예약'],
    leadAuto: [
        'Điền ngày ở và cách liên hệ. Còn phòng thì đơn đặt phòng của bạn được tạo ngay, chưa cần trả tiền. Lễ tân Nine Housing sẽ liên hệ với bạn để xác nhận.',
        'Tell us your dates and how to reach you. If a room is available, your booking is created right away, with no payment yet. Our front desk will contact you to confirm.',
        '日程とご連絡先をご入力ください。空室があればすぐに予約が作成されます。この時点でのお支払いは不要です。スタッフより確認のご連絡をいたします。',
        '날짜와 연락처를 입력해 주세요. 빈 객실이 있으면 바로 예약이 생성되며, 지금 결제하지 않으셔도 됩니다. 프런트에서 확인 연락을 드립니다.',
    ],
    testMode: ['Chế độ thử: bạn đang đăng nhập quản trị. Đơn gửi từ đây được tạo thật trên Bluejay và ghi là ĐƠN THỬ.', 'Test mode: a real booking marked as a test will be created.', 'テストモード', '테스트 모드'],
    emailReq: ['EMAIL', 'EMAIL', 'メール', '이메일'],
    sendAuto: ['Đặt phòng', 'Book now', '予約する', '예약하기'],
    booked: ['Đơn đặt phòng của bạn đã được tạo', 'Your booking has been created', 'ご予約を承りました', '예약이 생성되었습니다'],
    bookedText: [
        'Bạn chưa phải trả tiền. Lễ tân Nine Housing sẽ liên hệ với bạn để xác nhận đơn và tổng tiền gồm thuế, phí.',
        'Nothing has been charged. Our front desk will contact you to confirm the booking and the total including taxes and fees.',
        'まだお支払いは発生していません。スタッフより、ご予約と税・手数料込みの合計金額の確認のご連絡をいたします。',
        '아직 결제된 금액은 없습니다. 프런트에서 예약과 세금·수수료를 포함한 총액을 확인해 연락드립니다.',
    ],
    bookedCode: ['Mã đặt phòng', 'Booking code', '予約番号', '예약 번호'],
    callUs: [
        'Tin báo tới lễ tân đang bị chậm. Bạn gọi hotline và đọc mã trên để được xác nhận ngay, không cần gửi lại.',
        'Our front desk may not have been notified yet. Please call us and give the code above. There is no need to submit again.',
        'スタッフへの通知が遅れている可能性があります。上記の番号をお電話でお伝えください。再送信は不要です。',
        '프런트 알림이 지연될 수 있습니다. 전화로 위 번호를 알려 주세요. 다시 보내실 필요는 없습니다.',
    ],
    noEmail: ['Bạn điền email đúng để Nine Housing tạo đơn đặt phòng nhé.', 'Please enter a valid email so we can create your booking.', '予約の作成に必要なため、正しいメールアドレスをご入力ください。', '예약 생성을 위해 올바른 이메일을 입력해 주세요.'],
    noReply: [
        'Web chưa nhận được phản hồi, nên chưa rõ đơn đã tới lễ tân chưa. Bạn gọi hotline để kiểm tra trước khi gửi lại nhé.',
        'We did not get a response, so we cannot tell whether your request arrived. Please call us to check before submitting again.',
        '応答がなく、送信が完了したか確認できません。再送信の前にお電話でご確認ください。',
        '응답을 받지 못해 전달 여부를 알 수 없습니다. 다시 보내기 전에 전화로 확인해 주세요.',
    ],
    name: ['HỌ VÀ TÊN', 'FULL NAME', 'お名前', '성함'],
    phone: ['ĐIỆN THOẠI / ZALO / WHATSAPP', 'PHONE / WHATSAPP / ZALO', '電話番号 / WhatsApp', '전화 / WhatsApp'],
    email: ['EMAIL (KHÔNG BẮT BUỘC)', 'EMAIL (OPTIONAL)', 'メール（任意）', '이메일 (선택)'],
    note: ['GHI CHÚ (KHÔNG BẮT BUỘC)', 'NOTE (OPTIONAL)', '備考（任意）', '메모 (선택)'],
    guests: ['SỐ KHÁCH', 'GUESTS', '人数', '인원'],
    send: ['Gửi yêu cầu', 'Send request', '送信する', '요청 보내기'],
    sending: ['Đang gửi…', 'Sending…', '送信中…', '보내는 중…'],
    nights: ['đêm', 'night(s)', '泊', '박'],
    estimate: ['Tiền phòng dự kiến', 'Estimated room rate', '客室料金の目安', '예상 객실 요금'],
    tax: ['chưa gồm thuế và phí', 'excluding taxes and fees', '税・手数料別', '세금 및 수수료 별도'],
    open: ['Hạng phòng này đang còn phòng trong những ngày bạn chọn.', 'This room type is available for your dates.', 'ご希望の日程でこのタイプは空室があります。', '선택하신 날짜에 이 객실 타입이 남아 있습니다.'],
    ask: ['Lễ tân sẽ kiểm tra phòng trống cho những ngày này.', 'Our front desk will check availability for these dates.', 'この日程の空室はスタッフが確認いたします。', '이 날짜의 빈 객실은 프런트에서 확인해 드립니다.'],
    done: ['Nine Housing đã nhận yêu cầu của bạn', 'We have received your request', 'リクエストを受け付けました', '요청을 받았습니다'],
    doneText: [
        'Đây chưa phải xác nhận đặt phòng. Lễ tân sẽ liên hệ với bạn để xác nhận phòng trống và tổng tiền.',
        'This is not a confirmed booking yet. Our front desk will contact you to confirm availability and the total.',
        'まだ予約は確定していません。スタッフより空室と合計金額をご連絡いたします。',
        '아직 확정된 예약이 아닙니다. 프런트에서 빈 객실과 총액을 확인해 연락드립니다.',
    ],
    code: ['Mã yêu cầu', 'Request code', '受付番号', '요청 번호'],
    urgent: ['Cần gấp, gọi', 'Urgent? Call', 'お急ぎの方はお電話ください', '급하시면 전화 주세요'],
    dates: ['Bạn kiểm tra lại ngày nhận và ngày trả phòng giúp Nine Housing.', 'Please check your check-in and check-out dates.', 'チェックイン・チェックアウト日をご確認ください。', '체크인·체크아웃 날짜를 확인해 주세요.'],
    contact: ['Bạn điền họ tên và số điện thoại đầy đủ nhé.', 'Please enter your name and a full phone number.', 'お名前と電話番号を正しくご入力ください。', '성함과 전화번호를 정확히 입력해 주세요.'],
    limited: ['Bạn vừa gửi nhiều yêu cầu. Vui lòng gọi hotline để được hỗ trợ ngay.', 'You have sent several requests. Please call our hotline for immediate help.', 'リクエストが多いため、お電話でお問い合わせください。', '요청이 많습니다. 전화로 문의해 주세요.'],
    failed: ['Yêu cầu chưa tới được lễ tân. Vui lòng gọi hoặc nhắn Zalo hotline giúp Nine Housing.', 'Your request did not reach our front desk. Please call or message our hotline.', 'リクエストを送信できませんでした。お電話またはZaloでご連絡ください。', '요청이 전달되지 않았습니다. 전화 또는 Zalo로 연락해 주세요.'],
};

const day = (offset: number, base?: string) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    return new Date(Date.parse((base || today) + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
};

interface Props { code?: string; room?: number }

export const BookingView: React.FC<Props> = ({ code, room }) => {
    const { language } = useLanguage();
    const li = Math.max(0, LANGS.findIndex((l) => l[0] === language));
    const T = HOME_TEXT[language].book;
    const { prices, auto } = useBooking();
    const start = BUILDINGS.find((b) => b.code === code) || BUILDINGS[0];

    const [building, setBuilding] = useState(start.code);
    const [idx, setIdx] = useState(room && start.r[room] ? room : 0);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [guests, setGuests] = useState(2);
    const [form, setForm] = useState({ name: '', phone: '', email: '', note: '', website: '' });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState<{ code: string; booked: boolean; notified: boolean } | null>(null);
    const [open, setOpen] = useState<{ key: string; free: boolean } | null>(null);

    const b = BUILDINGS.find((x) => x.code === building) || BUILDINGS[0];
    const datesOk = !!from && !!to && to > from;
    const key = `${building}|${idx}|${from}|${to}|${guests}`;

    // Tiền phòng: đêm thứ 6 và thứ 7 tính giá cuối tuần
    const quote = useMemo(() => {
        if (!datesOk) return null;
        const [weekday, weekend] = prices[b.code][idx];
        let total = 0;
        let nights = 0;
        for (let d = from; d < to && nights < 100; d = day(1, d)) {
            total += [5, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay()) ? weekend : weekday;
            nights++;
        }
        return { total, nights };
    }, [datesOk, prices, b.code, idx, from, to]);

    useEffect(() => {
        if (!datesOk) return;
        let alive = true;
        const timer = window.setTimeout(() => {
            fetch(`/api/public/booking?building=${encodeURIComponent(b.code)}&from=${from}&to=${to}&adults=${guests}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((d: { ok?: boolean; rooms?: { kind: string; rooms: number[]; open: boolean }[] } | null) => {
                    const sample = ROOM_SAMPLE[b.code][idx];
                    const free = !!d?.ok && !!d.rooms?.some((x) => x.open && (x.rooms.includes(sample) || (!x.rooms.length && x.kind === b.r[idx][0])));
                    if (alive) setOpen({ key, free });
                })
                .catch(() => { });
        }, 500);
        return () => { alive = false; window.clearTimeout(timer); };
    }, [datesOk, b, idx, from, to, guests, key]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        if (!datesOk) { setError(TX.dates[li]); return; }
        setBusy(true);
        setError('');
        try {
            const res = await fetch('/api/booking-request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ building: b.code, room: idx, from, to, guests, lang: language, quoted: quote?.total || 0, ...form }),
            });
            const d = await res.json().catch(() => ({ error: 'noReply' }));
            if (res.ok && d.ok) { setDone({ code: d.code, booked: !!d.booked, notified: d.notified !== false }); window.scrollTo({ top: 0 }); return; }
            setError(d.error === 'dates' ? TX.dates[li] : d.error === 'contact' ? TX.contact[li] : d.error === 'email' ? TX.noEmail[li] : d.error === 'limited' ? TX.limited[li] : d.error === 'noReply' ? TX.noReply[li] : TX.failed[li]);
        } catch {
            setError(TX.noReply[li]);
        } finally {
            setBusy(false);
        }
    };

    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
    const call = <a href={HOTLINE_TEL}><b>{HOTLINE}</b></a>;

    if (done) {
        return (
            <div className="nh-home nh-wrap nh-pad nh-book-page" role="status">
                <h1>{done.booked ? TX.booked[li] : TX.done[li]}</h1>
                <p className="nh-lead">{done.booked ? TX.bookedText[li] : TX.doneText[li]}</p>
                <p className="nh-lead">{done.booked ? TX.bookedCode[li] : TX.code[li]}: <b>{done.code}</b></p>
                {!done.notified && <p className="nh-form-error">{TX.callUs[li]}</p>}
                <p className="nh-lead">{TX.urgent[li]} {call}</p>
            </div>
        );
    }

    return (
        <div className="nh-home nh-wrap nh-pad nh-book-page">
            <p className="nh-eyebrow">{T.eyebrow}</p>
            <h1>{auto ? TX.titleAuto[li] : TX.title[li]}</h1>
            <p className="nh-lead" style={{ maxWidth: '720px', marginBottom: '28px' }}>{auto ? TX.leadAuto[li] : TX.lead[li]}</p>
            {auto === 'test' && <p className="nh-form-error">{TX.testMode[li]}</p>}
            <form className="nh-book-form" onSubmit={submit}>
                <label className="nh-field">{T.fBuilding}
                    <select className="nh-input" value={b.code} onChange={(e) => { setBuilding(e.target.value); setIdx(0); }}>
                        {BUILDINGS.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
                    </select>
                </label>
                <label className="nh-field">{T.fType}
                    <select className="nh-input" value={idx} onChange={(e) => setIdx(Number(e.target.value))}>
                        {b.r.map((x, i) => <option key={i} value={i}>{TY[x[0]][li]} · {x[1]} m²{x[2] ? ' · ' + Q[x[2]][li] : ''}</option>)}
                    </select>
                </label>
                <label className="nh-field">{T.fIn}
                    <input className="nh-input" type="date" required min={day(0)} value={from} onChange={(e) => { const v = e.target.value; setFrom(v); if (v && to <= v) setTo(day(1, v)); }} />
                </label>
                <label className="nh-field">{T.fOut}
                    <input className="nh-input" type="date" required min={from ? day(1, from) : day(1)} value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
                <label className="nh-field">{TX.guests[li]}
                    <select className="nh-input" value={guests} onChange={(e) => setGuests(Number(e.target.value))}>
                        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                </label>
                <label className="nh-field">{TX.name[li]}
                    <input className="nh-input" required maxLength={80} autoComplete="name" value={form.name} onChange={set('name')} />
                </label>
                <label className="nh-field">{TX.phone[li]}
                    <input className="nh-input" type="tel" required maxLength={40} autoComplete="tel" value={form.phone} onChange={set('phone')} />
                </label>
                <label className="nh-field">{auto ? TX.emailReq[li] : TX.email[li]}
                    <input className="nh-input" type="email" required={!!auto} maxLength={120} autoComplete="email" value={form.email} onChange={set('email')} />
                </label>
                <label className="nh-field wide">{TX.note[li]}
                    <textarea className="nh-input" rows={3} maxLength={600} value={form.note} onChange={set('note')} />
                </label>
                <input className="nh-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={form.website} onChange={set('website')} />
                {quote && (
                    <p className="nh-quote" aria-live="polite">
                        {TX.estimate[li]}: <b>{vnd(quote.total, language)}</b> · {quote.nights} {TX.nights[li]} ({TX.tax[li]})
                        {open?.key === key && <><br />{open.free ? TX.open[li] : TX.ask[li]}</>}
                    </p>
                )}
                {error && <p className="nh-form-error" role="alert">{error} {call}</p>}
                <button type="submit" className="nh-btn-navy" disabled={busy}>{busy ? TX.sending[li] : auto ? TX.sendAuto[li] : TX.send[li]}</button>
            </form>
        </div>
    );
};
