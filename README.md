# CrowLLM provider for Pi and OMP

A shared provider extension for dynamic CrowLLM model discovery, pricing validation, cached metadata enrichment and session reconciliation across Pi and OMP.

## Status

Under development. The shared core and adapter contracts are implemented; native extension entry points and authenticated pricing integration are not yet complete. Installation instructions will follow once native integration is verified.

## Development

Requires Node.js 22 or newer.

```sh
npm run test:syntax
npm test
```

Individual suites can be run with `node scripts/run-tests.mjs <phase>`, using catalog, http, cache, lifecycle or adapters.

Native integration tests run separately with `npm run test:host` and require an isolated launch matrix (`CROWLLM_HOST_MATRIX`). They use local fixtures rather than live inference.

## Continuous integration

GitHub Actions runs shared contracts on Node 22 and 24, and separate native integration jobs for pinned Pi 0.84.4 and OMP 18.20.3. Native jobs require the launch matrix configuration.

See [SPEC.md](SPEC.md) for architecture and behavioral contracts.
