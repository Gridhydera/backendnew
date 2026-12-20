# Live Tracking API

Base path: `/api/v1/tracking`. All requests require the existing Grid session cookie and CSRF header for writes, or an authenticated Bearer token. Tracking writes are limited to the signed in employee. Admin reads all employees, Manager reads reporting descendants, and Member reads self.

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| POST | `/start` | `{ "deviceId": "phone-1" }` | `{ "data": { "id", "employeeId", "startedAt", "status" } }` |
| POST | `/stop` | empty | `{ "data": { "id", "endedAt", "status" } }` |
| GET | `/status` | none | `{ "data": { "session", "intervalSeconds" } }` |
| POST | `/locations` | `{ "sessionId", "point": { "capturedAt", "latitude", "longitude", "accuracyMetres", "speedMetresPerSecond", "headingDegrees" } }` | `{ "data": { "accepted", "duplicates", "sessionId" } }` |
| POST | `/locations/bulk` | `{ "sessionId", "points": [...] }` (1 to 1000) | same as above |
| GET | `/live?employeeId=&officeId=` | optional filters | `{ "data": [{ "employeeId", "name", "status", "latitude", "longitude", "capturedAt" }] }` |
| GET | `/history/:employeeId?date=YYYY-MM-DD` | UTC date | `{ "data": { "employeeId", "date", "sessions", "points", "visits" } }` |

`capturedAt` is an ISO timestamp. Coordinates and accuracy are raw device readings. Duplicate `(sessionId, capturedAt)` samples are ignored in bulk sync. A stopped or foreign session rejects updates. Status is `live`, `stationary`, `stale`, or `offline`.

Socket.IO namespace: `/tracking`. Send the Grid cookie or `auth: { token: "..." }`. The server authenticates the connection and joins only authorized employee rooms. Events: `tracking:connected` with `{employeeIds}`, `tracking:location` with a GPS point and employee ID, `tracking:status` with `{employeeId,status}`, and `tracking:error`. Reconnect with Socket.IO's standard reconnection mechanism and refresh `/live` after reconnect.

Set `TRACKING_INTERVAL_SECONDS` (default 30) and `TRACKING_STALE_AFTER_SECONDS` (default 180). Automatic GPS history cleanup is disabled unless `TRACKING_HISTORY_RETENTION_DAYS` is set to an integer from 30 to 3650. When configured, old GPS points are removed at startup and once daily. Configure `CORS_ORIGINS` with exact frontend origins.

For Nginx, proxy `/socket.io/` to the NestJS server with `proxy_http_version 1.1`, `proxy_set_header Upgrade $http_upgrade`, `proxy_set_header Connection "upgrade"`, `proxy_set_header Host $host`, and a suitable `proxy_read_timeout` (for example `60s`). The map uses only the Google Maps JavaScript API; GPS updates do not invoke paid routing or geocoding calls.
