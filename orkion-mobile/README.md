# ORKION Mobile

React Native app (Expo) for the ORKION ownership platform.

## Setup

```bash
cd orkion-mobile
npm install
```

Install `babel-plugin-module-resolver` for path aliases:
```bash
npm install -D babel-plugin-module-resolver
```

## Development

### Android emulator / Expo Go
```bash
npx expo start
```
Scan the QR code with Expo Go (Android/iOS) or press `a` for Android emulator.

**Note:** The API_URL in `src/api/client.ts` is set to `10.0.2.2:8000` (Android emulator → host localhost).  
For a **physical device**, change it to your machine's LAN IP: e.g. `http://192.168.1.42:8000`

## Build APK (via EAS)

1. Install EAS CLI:
```bash
npm install -g eas-cli
eas login
```

2. Build a debug APK:
```bash
npx eas build --platform android --profile preview
```

3. Build a release APK:
```bash
npx eas build --platform android --profile apk
```

The APK link is provided by EAS when the build completes.

## Screens

### Owner App
| Screen | Description |
|--------|-------------|
| Login / Register | Dual-mode auth (owner / staff) |
| Dashboard | Vehicle list + quick nav tiles + open case badge |
| My Car | Vehicle details + service history |
| Service | 4-step booking flow (vehicle → type → date → confirm) |
| AI Chat | Persistent conversation with ORKION Assistant |
| Loyalty | Animated SVG ring + tier + ledger |
| Documents | Upload/delete PDFs and images per vehicle |
| Cases | Raise and track support cases |
| Insights | Wear forecast + vehicle tips |
| Preferences | Privacy toggles + channel + language |

### Staff App
| Screen | Description |
|--------|-------------|
| Staff Dashboard | Customer list + KPI tiles + search |
| Owner 360 | Twin metrics + AI supervisor trigger + churn risk |

## Architecture

- **Navigation:** React Navigation v6 (native stack + bottom tabs)
- **Auth storage:** expo-secure-store (encrypted)
- **API:** Shared FastAPI backend at `API_URL` (same as web app)
- **Theme:** `src/theme/index.ts` — ORKION navy/teal palette
