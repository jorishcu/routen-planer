// Link, um die gespeicherte Strecke in Google Maps zu öffnen.
// Google Maps nimmt höchstens 9 Zwischenziele an.
export function googleMapsUrl(route) {
  const wps = route.waypoints || [];
  if (wps.length < 2) return null;
  const fmt = (w) => `${w.position[1].toFixed(6)},${w.position[0].toFixed(6)}`;
  const params = new URLSearchParams({
    api: '1',
    origin: fmt(wps[0]),
    destination: fmt(wps[wps.length - 1]),
    travelmode: 'driving',
  });
  const vias = wps.slice(1, -1).slice(0, 9);
  if (vias.length) params.set('waypoints', vias.map(fmt).join('|'));
  return `https://www.google.com/maps/dir/?${params}`;
}
