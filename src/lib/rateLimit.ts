// Giới hạn số lần gọi theo địa chỉ và theo ngày (tính trong bộ nhớ, đặt lại khi khởi động lại web).
export const clientIp = (request: Request) => (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";

export function makeLimiter(perIp: number, windowMs: number, perDay: number) {
  const hits = new Map<string, number[]>();
  let day = "";
  let count = 0;
  return (request: Request): boolean => {
    const ip = clientIp(request);
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    if (today !== day) { day = today; count = 0; }
    const recent = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (recent.length >= perIp || count >= perDay) return false;
    if (hits.size > 5000) hits.clear();
    hits.set(ip, [...recent, now]);
    count++;
    return true;
  };
}
