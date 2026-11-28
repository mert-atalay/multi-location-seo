// Distance between two points on the earth, good to well under a kilometre at city scale.

export interface Point {
  lat: number;
  lng: number;
}

export function haversineKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(km: number, unit: "km" | "mi"): string {
  const value = unit === "mi" ? km * 0.621371 : km;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}
