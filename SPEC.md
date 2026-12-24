# CrowLLM provider

Status: implementation preview; shared contracts pass, native process and authenticated live verification pending. One TypeScript package; core owns all policy, two small host adapters translate lifecycle and model structures. Existing VPS versions observed: Pi 0.84.4; OMP 18.20.3; Node 25.9.0; Bun 1.4.4. Pin these for initial host testing, then add supported latest and previous versions. Do not assume current upstream main exactly matches installed versions.

## Evidence and unresolved gates

- Public `/v1/models`, `/api/pricing` and `/api/status` were verified on 2026-12-17. The public catalog returned 150 roster IDs and 104 price rows; the two are not interchangeable. Token prices are normalized from actual model/completion/cache ratios and USD quota scale. Public prices are not proof of the account's effective group discount. Omitted cache multipliers use new-api's billing defaults: `cache_ratio` 1.0 (cache read at input rate) and `create_cache_ratio` 1.25. Malformed optional cache values stay unknown for nonzero prices. Fixed-request pricing remains unsupported.
- Gateway official model facts are joined by exact ID, with a case-insensitive base fallback only for `:free` and `-thinking` wire variants (variant inherits its base's facts; ambiguous base keys are dropped). `-thinking` variants omitted from price rows inherit the base token rate because published base/thinking pairs share it; `:free` never inherits a base price. OpenRouter and Models.dev provide optional metadata; Artificial Analysis provides optional headline indices through its documented keyed free API (local/internal use, attributed, no redistribution). Ambiguous identities remain unmatched. Native picker display uses the model display name because OMP's pinned provider schema has no verified benchmark field.
- Native process tests, balance/usage integration, authenticated group-specific rates, confirmation UI and all prospective regressions below are outstanding. GitHub Actions execution is currently blocked by the owner's billing/spending limit; the VPS does not permit creation of a network namespace.

## Architecture and invariants

```
HTTP source adapters -> shared validation/field merge -> snapshot -> shared reconciliation
                                        |                         |
                              persistent enrichment cache    Pi / OMP adapters
```

Only provider roster establishes availability; verified absence removes a model; fetch failure leaves unverified identities, not a successful empty roster. Exact provider+wire ID; never fuzzy match for pricing or routing. Metadata aliases must have positive vendor/revision evidence. Supplementary context/capabilities are upper bounds or hints, not guarantees of gateway support. Prefer actual gateway limits when available; the canonical record keeps unknown limits/prices as null. Every chat-protocol roster model is projected: native projection substitutes the hosts' own defaults (128000 context window, 16384 max output capped to context, zero cost fields) when gateway facts are missing so no model is hidden from the picker. Distinguish zero/false from null; missing canonical pricing is never treated as free for the free-to-paid confirmation comparison.

Start roster and pricing concurrently on startup/resume — asynchronously in the background, never blocking registration — and again before inference; there is no refresh command. Only gate CrowLLM usage, not unrelated providers. Fresh supplementary cache (24h catalog TTL) bypasses fetch; stale-while-revalidate, with field timestamps and version/provenance; optional benchmark cache seven days and descriptions seven days if available independently. Publish coherent snapshots atomically; late enrichment must not reintroduce a removed ID or change billing. Use bounded timeouts (60 s default discovery timeout) and cancellation; no unbounded polling or per-model request waterfall. A slow optional catalog can fill previously unknown fields later without blocking valid models. On full refresh failure, cached identities retained for explanation, no unverified inference by default. An authenticated, verified new roster with unavailable pricing is not an empty roster; price status is unknown/stale and models remain selectable. No auto-paid fallback, even in headless/RPC. Warn price increases before inference; free-to-paid requires explicit confirmation. A context shrink triggers host-native context checks; no historical message rewriting. Do not modify unrelated host config or override built-in providers.

## Draft test seams (not final public APIs)

Tests import shared `src/core/index.ts` and `src/adapters/{pi,omp}.ts` via environment-overridable paths; no additional packages required. Keep the seams internal and revise naming once the canonical source layout is established, without weakening assertions.

- `buildCatalog(input)` receives raw roster plus *normalized* pricing, metadata and aliases. Returns `{models, availability}`. Model fields: `id`, `selectable`, `pricing` (null or per-million USD rates), `contextWindow`, `maxOutput`, `tools`, `vision`, `reasoning`, `description`, `benchmarks`, `provenance`, `priceStatus`. Every chat-protocol roster model is selectable; missing fields stay null; malformed authoritative roster rejects. Provenance labels in these tests are minimal; production can retain richer timestamps and source details with a small test accessor. Explicit alias is a verified enrichment relation, never a wire ID rewrite. Canonical records must be independent of input mutation.
- `createDiscovery({sources, timeoutMs?, clock?, cache?})` exposes `refresh`, `snapshot`, `close`. Sources are functions taking an AbortSignal; returns a coherent snapshot. `close` aborts and invalidates outstanding work; no late publication. Inject clock and controlled promises to test timing. Tests assert the shared behavior, not how many internal functions exist.
- `reconcile({reference, previous?, current})` => `{action:'use'|'block'|'confirm'|'ignore', model?, reason?, notices?}`. Resolve current identity before request; historical values only for comparison. Do not expose test-only runtime methods.
- `createHttpSources({urls, credential, fetch})` creates direct HTTP source functions; allow URL injection in test construction only. Production fixed trusted URLs and native credential resolver. Reject redirects for authenticated requests (especially cross-origin), redact secrets, bound response size, never send CrowLLM credentials to optional services. `roster(signal)` returns raw validated JSON; `openrouter(signal)` produces normalized metadata. Public pricing normalization is implemented separately; account-specific billing remains a verification gate.
- Host `projectModel(record)` maps every selectable chat model to native shape (with host defaults for unknown limits/costs) or null for unsupported protocols. `registerCrowLLM(hostApi, discovery)` wires native registration and returns a closeable lifecycle owner. The adapter unit tests use a small fake host port; actual callback types, benchmark mapping and lifecycle must be validated on pinned host binaries. Never invent benchmark fields or patch the picker if native data path suffices.

## Prospective regressions and real-host functional matrix

Run the same scenarios against each actual host, isolated temporary home/config, local HTTP fixture gateway; forbid real inference spend and outside network except opt-in live checks. Use PTY for picker and UI assertions, JSON/RPC/headless for programmatic assertions, and assert wire requests, not just exit status. No fake host counts as functional compatibility. These scenarios are written acceptance cases, not yet automated real-host executions.

| ID | Scenario / expected observable result |
|---|---|
| R01 | Delayed discovery, cold home, configured CrowLLM default: no different provider selected; wait for verified intended model or clear error. Pi #6948, #8810. |
| R02 | Resume / fork with retired model: no paid fallback, no outgoing request, clear explanation in TUI, print, JSON and RPC. Pi #12234. |
| R03 | Same restored ID with changed cost/context: active object uses latest fields; previous transcript attribution unchanged. |
| R04 | Slow optional API and stalled roster: picker remains interactive, cancellation closes outstanding work. Pi #7153. |
| R05 | Refresh twice, then /reload: no duplicates, removed ID gone, new ID immediately usable. Pi #6999. |
| R06 | Login/logout/key rotation during session: verify refreshed authorization; no other account's availability or prices. Pi #5971. |
| R07 | OMP host-cache hit with deleted upstream model: startup/resume fetch truly goes to gateway; old ID not selectable. |
| R08 | Host registry filters/globs and model ID contains `/`, `:free`, punctuation: exact selection and wire identity. |
| R09 | Default model unavailable during preflight and becomes available later: no unexpected implicit selection or silent paid request. |
| R10 | Concurrent sessions, one warm one cold: consistent shared cache, no cross-account cache collision. |
| R11 | Mid-generation registry refresh: immutable request model snapshot; next request reconciles. |
| R12 | On confirmed model-not-found, refresh once and stop; generic 404 from wrong path must not mark a model deleted. |
| R13 | Host-native fallback chains, roles, subagents and auto model selection: cannot bypass retired-model or spend confirmation policy. |
| R14 | `--list-models`, `--model`, `--continue`, resume/fork, interactive picker, headless and RPC: equivalent verified roster. |
| R15 | OMP native picker: intelligence score visible beside exact matched model; missing/ambiguous score blank; no wrong revision score. |
| R16 | OMP aliases and reasoning variants: compare benchmark scale/version and retain unknown rather than arbitrary conversion. |
| R17 | Pi `/crowllm info`: unsupported fields still retrievable; source, freshness, and benchmark scale displayed. |
| R18 | Stream split UTF-8, multiple SSE events per chunk, tool calls, terminal stop, usage, cancellation: the bundled transport in src/adapters/stream.ts preserves semantics, with no host pi-ai imports, so the Pi entry loads on any Pi version. |
| R19 | Strict gateway parameter schema: unsupported reasoning, tools, cache controls, response formats omitted or rejected before spend. |
| R20 | Cross-model/provider conversation: previous thinking blocks, tool results and image messages handled by native host transformation. |
| R21 | 402/429/503, timeout, connection closed mid-stream: no duplicate generation charge via uncontrolled retry. |
| R22 | HTTP 200 JSON error envelope / HTML challenge / malformed/truncated body: never treated as successful empty catalog. |
| R23 | Rate-limited or blocked pricing while roster succeeds: incomplete models clearly nonselectable, other providers unchanged. |
| R24 | Free model becomes metered between restore and first inference: no automatic request; explicit confirmation, then fresh check. |
| R25 | Cost accounting: input/output/cache, units, fractional values, actual response usage; unknown remains unknown. |
| R26 | Process interruption during cache write: old valid or new valid JSON, never partially written file. |
| R27 | Two writers, old request finishes last: cannot overwrite newer cache generation. |
| R28 | Clock moves backwards/future cache timestamps/schema changes: bounded freshness, safe invalidation. |
| R29 | Cache permission errors, symlink path, read-only FS, disk full: continue without cache, never leak credentials. |
| R30 | ETag 304 retains last good data; 304 without valid prior snapshot forces fresh fetch or reports failure. |
| R31 | Partial enrichment returns after roster generation changes: join only into current exact identities and revision. |
| R32 | Untrusted catalog names/descriptions contain ANSI escapes/control characters/very long strings: sanitized display, wire ID unchanged or rejected if invalid. |
| R33 | Unknown future model protocol: retained as diagnostic, never incorrectly registered as chat. |
| R34 | Same base family with free/paid/preview/revision suffix: independent prices and identities; no heuristic alias collision. |
| R35 | Model/context metadata conflicts: conservative validated cap; no tool/vision enablement solely by upstream model capability. |
| R36 | Optional sources both unavailable with valid cached data: usable verified models; no network retry storm. |
| R37 | Balance zero, missing, 401, invalid currency/precision, timeouts: distinguish unavailable from zero; never send credentials in output. |
| R38 | Install independently in each host; uninstall removes only CrowLLM registrations; package has no dependency on other harness. |
| R39 | Real-host matrix version upgrade: native API typecheck, extension load, discovery, picker, resume and stream tests. |
| R40 | Run 100 concurrent refresh callers and thousands of models: bounded network calls and memory; deterministic output, no listeners leaked. |
| R41 | HTTP redirect/credential isolation, large response, bad JSON and timeout: refuse unauthenticated redirects and safely limit memory. |
| R42 | No hard-coded roster; diff observed live IDs against registered + explicitly diagnosed incomplete/unsupported IDs, no unexplained omissions. |
| R43 | Multiple price tiers, group-specific multipliers, promotion expiry and cache rates: verify unit conversions against authenticated service billing, no guessed zero. |
| R44 | Optional benchmark update arrives while native picker open: refresh native model projection without selection change. |

## Reference reading

- Pi docs: https://docs.pi.dev/latest/custom-provider
- OMP model discovery: https://github.com/can1357/oh-my-pi/blob/main/packages/coding-agent/src/config/model-provider-discovery.ts
- OMP docs: https://github.com/can1357/oh-my-pi/blob/main/docs/models.md
- Pi historical issues: https://github.com/earendil-works/pi/issues/6948 ; https://github.com/earendil-works/pi/issues/8810 ; https://github.com/earendil-works/pi/issues/7153 ; https://github.com/earendil-works/pi/issues/6999 ; https://github.com/earendil-works/pi/issues/5971 ; https://github.com/earendil-works/pi/pull/12234
- https://github.com/balcsida/pi-provider-litellm (identity and price/capability limits)
- https://github.com/BlueOcean223/pi-provider (unsafe-to-reuse default cost/context policy)
- https://github.com/gtrabanco/pi-nan-provider (native compatibility regressions)
- https://github.com/crowtf/dify-crowllm (preset model staleness)

## TDD expansion: ordered build gates

`npm test` executes fixtures → catalog/validation → HTTP → cache → lifecycle/reconciliation → adapters. It continues after red phases to expose all missing contracts; `node scripts/run-tests.mjs <phase>` is the focused red/green loop. Actual-host tests are separate (`npm run test:host`), and fail explicitly when the launch matrix is missing. No test depends on a prior test's state.

Additional proposed seam: `createCache({directory,clock?})` returns `read(source)` and `write(source,entry)`. Entries are plain normalized data with `{schemaVersion:1,rows,fetchedAt,etag?}`. `read` returns null for absent/corrupt/incompatible cache. Reject invalid inputs and credential fields before writing. Fixed source names only; concurrent writes compare generation/freshness under an atomic cross-process transaction. Timestamps are milliseconds. A cache entry is not evidence of availability. Future timestamps are stale; process wall clock is not sufficient as a concurrency ordering mechanism. In production prefer a monotonically assigned generation/conditional commit under lock. The timestamp-based test is a minimum ordering contract, not an implementation prescription.

Additional decisions: reject control characters and whitespace-only IDs; invalid core price dimensions leave pricing unknown while the model stays selectable; invalid optional cache prices become unknown rather than invented rates; conflicting duplicate price records cannot win based on input order. Unknown capability is not truthy. Context and output values must be positive safe integers. Reconciliation reports `context-shrunk` and any price-dimension increase independently. A transition from an entirely zero rate to any positive charge, including cache charges, requires confirmation. Optional enrichment can asynchronously fill unknown limits/capabilities; it may never add a model absent from the verified roster. No optional benchmark refresh is allowed to switch selected identity.

### Functional harness launch matrix

The actual-host executable suite is in `tests/functional/host.test.mjs`. It runs three shared scenarios per host against ephemeral loopback HTTP: fresh list + removal, exact streamed request, and retired-model session restoration. Configure `CROWLLM_HOST_MATRIX` as JSON with `pi` and `omp` entries, each containing `verifiedOffline: true`, `env` (string values), and `list`, `infer`, `save`, `resume` arrays of **actual executable + arguments** for the installed version. Supported interpolation: `{HOME}`, `{BASE}`, `{MODEL}`, `{OTHER}`, `{SESSION}`. Use an explicit test-only endpoint injection seam for roster, normalized pricing, metadata and chat; never add an unchecked production environment override. The fixture `/test/pricing` shape is normalized synthetic pricing, not an asserted CrowLLM endpoint. The driver must pin the actual extension, disable all other providers/extensions and outbound networking except loopback (OS sandbox or network namespace), and use isolated state. Default launch arguments and fixture entrypoints are now supplied; actual host execution is still unverified. CI creates a loopback-only network namespace. `verifiedOffline` is an explicit configuration assertion, not a sandbox implementation. Do not enable the live network in this runner. Actual PTY picker, RPC, subagent, paid confirmation and stream-failure cases remain specified in R01–R44 rather than automated here.

### Cross-language policy

The future Python A0Lite plugin has the same identity, freshness, billing, enrichment and reconciliation policy. Port language-independent cases and synthetic fixtures, not Pi/OMP API shapes; Python will use unittest and a loopback fixture gateway. Do not introduce a cross-language daemon or RPC layer simply to share code. Share contracts and fixture data between implementations where useful.
