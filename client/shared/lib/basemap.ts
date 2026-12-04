// CARTO basemap tiles. CARTO requires an API key (`?key=`) and visible
// attribution. The key ships in the client bundle, so it is public.
const key = import.meta.env.VITE_CARTO_API_KEY;

export function cartoTileUrl(style: "light_all" | "dark_all"): string {
  const url = `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png`;
  return key ? `${url}?key=${encodeURIComponent(key)}` : url;
}

export const CARTO_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, &copy; <a href="https://carto.com/attributions">CARTO</a>';
