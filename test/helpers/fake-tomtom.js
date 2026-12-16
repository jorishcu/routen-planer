// Nachgebauter TomTom-Server für Tests. Antwortet im Format der echten TomTom-APIs
// (Search API 2, Routing API 1, Traffic Incidents API 5).
import http from 'node:http';

const ROUTE_POINTS = [
  [10.20731, 53.48953],
  [10.20604, 53.48819],
  [10.21125, 53.48714],
  [10.22496, 53.48178],
  [10.23245, 53.48127],
  [10.23924, 53.47976],
];

export function startFakeTomtom({ delaySeconds = 0, incidents = null } = {}) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    calls.push(url.pathname);
    const send = (obj, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (!url.searchParams.get('key')) return send({ error: 'missing key' }, 403);

    if (url.pathname.startsWith('/search/2/search/')) {
      return send({
        results: [
          {
            type: 'POI',
            poi: { name: 'Hamburger Sternwarte' },
            address: { freeformAddress: 'Gojenbergsweg 112, 21029 Hamburg' },
            position: { lat: 53.479709, lon: 10.239214 },
          },
        ],
      });
    }
    if (url.pathname.startsWith('/routing/1/calculateRoute/')) {
      const traffic = url.searchParams.get('traffic') === 'true';
      return send({
        routes: [
          {
            summary: {
              lengthInMeters: 2803,
              travelTimeInSeconds: 462 + (traffic ? delaySeconds : 0),
              trafficDelayInSeconds: traffic ? delaySeconds : 0,
              noTrafficTravelTimeInSeconds: 462,
              historicTrafficTravelTimeInSeconds: 470,
              liveTrafficIncidentsTravelTimeInSeconds: 462 + delaySeconds,
            },
            legs: [{ points: ROUTE_POINTS.map(([lon, lat]) => ({ latitude: lat, longitude: lon })) }],
            guidance: {
              instructions: [
                { street: 'Am Bahnhof' },
                { street: 'Weidenbaumsweg' },
                { street: 'Bergedorfer Straße', roadNumbers: ['B5'] },
                { street: 'Gojenbergsweg' },
              ],
            },
            sections: [],
          },
        ],
      });
    }
    if (url.pathname === '/traffic/services/5/incidentDetails') {
      return send({
        incidents: incidents ?? [
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [[10.2075, 53.4885], [10.2082, 53.4873]] },
            properties: {
              id: 'fake-sander-damm',
              iconCategory: 8,
              magnitudeOfDelay: 4,
              events: [{ description: 'Gesperrt', code: 401, iconCategory: 8 }, { description: 'Baustelle', code: 701, iconCategory: 9 }],
              startTime: '2026-12-14T04:38:15Z',
              endTime: '2099-12-18T17:00:00Z',
              from: 'Sander Damm',
              to: 'Sander Damm',
              length: 133,
              delay: 0,
              timeValidity: 'present',
            },
          },
        ],
      });
    }
    send({ error: 'unknown' }, 404);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
