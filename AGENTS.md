# AGENTS.md

## Project Overview

Angular 22 single-page app that scans Ethereum smart-contract events via web3.js. Provider, contract, ABI, block range, and search state live in the URL; there is no backend.

## Main Structure

```text
src/app/
├── app.module.ts                 # Angular module and Material providers
├── app-routing.module.ts         # Router module; currently no routes
├── pages/main/                   # Standalone application shell
├── components/
│   ├── settings/                 # Provider, contract, ABI and block controls
│   ├── events-table/             # Event table, filtering, sorting and pagination
│   └── modal-dialog/             # Block and transaction details
├── services/
│   ├── reader.service.ts         # Event loading and ABI processing
│   ├── provider.service.ts       # Web3 HTTP/WS connection
│   └── utils.service.ts          # URL, formatting and ABI utilities
└── models/
    └── event.ts                  # EthEvent model and global event map
```

## Architecture and Flow

- `main.ts` bootstraps `MainComponent` directly.
- `MainComponent` initializes `Reader`, which starts scheduled block and event loading.
- `Reader` reads URL query parameters, decodes the ABI, creates a Web3 contract instance, fetches events, and stores them in `EventData`.
- `ProviderService` creates Web3 HTTP or WebSocket providers and tracks connection/sync status.
- `SettingsComponent` updates URL parameters and reloadable application state.
- `EventsTableComponent` renders `EventData` with Angular Material search, sorting, and pagination.
- `ModalDialogContentComponent` loads detailed block or transaction information through Web3.

## UI and Dependencies

The UI uses Angular Material, CDK table features, Reactive Forms, and RxJS. Other notable dependencies are:

- `web3` for blockchain access
- `pako` for ABI compression/decompression
- `blockies` for event icons
- `json-stringify-pretty-compact` for ABI formatting
- Jest and `jest-preset-angular` for tests

## Notable Design Characteristics

- Configuration is bookmarkable and shareable through URL query parameters.
- The application is primarily state-driven by a singleton `Reader` service rather than routed pages.
- Event values are HTML-escaped before table rendering, and event-table highlighting is centralized in `HighlightSearch`.
- URL and blockchain data are untrusted. Keep ABI size/decompression limits and compression format checks.
- External RPC endpoints are required at runtime; there is no application backend or database.

## Commands
- `npm ci` – install; `npm start` – dev server on port 55226
- `npm test` – Jest (jest-preset-angular); `npm run lint` – ESLint
- `npm run build` – production build to `dist/ethereum-event-scan`
- Docker: build the app first, then `docker build .` (nginx-unprivileged, port 8080)

## Layout
- `src/main.ts` – bootstraps the standalone `MainComponent` and enables the web3/zod jitless configuration
- `src/app/components/settings/` – provider, contract, ABI, block-range, and URL reactive-form controls
- `src/app/components/settings/directives/json-formatter.directive.ts` – ABI JSON pretty/compact formatting
- `src/app/components/events-table/` – event table, search/filtering, sorting, pagination, and responsive table behavior
- `src/app/components/events-table/pipes/highlight-search.pipe.ts` – HTML-safe search highlighting; keep it consistent with all event rendering
- `src/app/components/modal-dialog/` – block and transaction detail dialogs
- `src/app/services/reader.service.ts` – URL/ABI decoding, contract creation, block polling, event range reads, and event caches
- `src/app/services/event-contract.ts` – fast replacement for web3 `getPastEvents`: raw `eth_getLogs`, log validation, and event decoding
- `src/app/services/provider.service.ts` – web3 HTTP/WS provider setup and connection/sync status
- `src/app/services/utils.service.ts` – URL parameters, block/timestamp formatting, ABI compression, and verified-contract ABI lookup
- `src/app/models/event.ts` – `EthEvent` model and in-memory `EventData` map
- `angular.json`, `package.json` – Angular build and dependency/test configuration
- `nginx.conf`, `secure_headers.conf` – runtime hardening and SPA routing (CSP, frame, referrer, permissions, and MIME headers)
- `Dockerfile`, `docker-compose.yml`, `.github/workflows/docker-build-push.yml` – image build, port mapping, and CI publishing

## Rules
- All data from the URL or the blockchain is untrusted. Never use `bypassSecurityTrust*` without escaping first; the `highlight` pipe HTML-escapes and must remain the only path to `innerHTML` for event data.
- Never build `RegExp` from user input without escaping.
- Keep limits on encoded ABI input and on decoded/decompressed ABI output.
- ABI data is URL state: plain JSON, URL-safe base64, gzip, zlib, and raw deflate formats are supported; preserve the existing decoder behavior.
- Configuration parameters are `start`, `end`, `provider`, `contract`, `abi`, and optional `searchKey`. Keep ABI last and preserve URL parameter ordering in `UtilsService.updateURLParameter`.
- Event reads may be split at block range limits or RPC result limits. Preserve event deduplication by block, transaction, and log identity.
- Provider URLs accept only HTTP(S)/WS(S) web3 providers. Do not introduce credentials or secrets in URLs or repository files.
- Always use self-hosted resources (fonts, icons, scripts, styles); no external CDNs (CSP allows only `'self'`).
- Don't commit secrets, test output (`jest-*.json`) or IDE files.
- Add/adjust a Jest spec next to the source file (`*.spec.ts`) for every behavior change; all tests must pass.
- Keep `npm audit --omit=dev` clean; use `overrides` in `package.json` only when no upstream fix exists, and verify web3 still works.
- Style: 4-space indentation, single quotes (see `.editorconfig`).

## Testing
- Jest tests are co-located under `src/**/*.spec.ts` and run in jsdom.
- Unit coverage should include URL ABI encoding/decoding, provider setup, event range behavior, settings validation, table filtering, and dialog rendering.
- `npm test` is the primary validation command; also run `npm run lint` and `npm run build` for source and Angular template changes.
