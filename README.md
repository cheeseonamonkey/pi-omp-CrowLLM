# CrowLLM provider — ordered RED suite

Test-only deliverable. No provider implementation, dependency installation, API credentials, or real inference. Node 22+; native ESM test files. The source seam paths are provisional and can point at the canonical implementation through `CROWLLM_CORE`, `CROWLLM_PI`, and `CROWLLM_OMP`. Do not create competing provider projects.

```sh
npm run test:syntax
npm run test:fixtures
npm test
node scripts/run-tests.mjs catalog
node scripts/run-tests.mjs http
node scripts/run-tests.mjs cache
node scripts/run-tests.mjs lifecycle
node scripts/run-tests.mjs adapters
```

See `SPEC.md` for invariants, evidence, provisional seams and 44 prospective real-host regressions. `npm run test:host` is a separate real-process integration suite requiring a verified, isolated host launch matrix (`CROWLLM_HOST_MATRIX`); never run it using actual credentials or real service endpoints. The suite intentionally fails when source modules or the launch matrix are absent. This is not a verified behavioral RED baseline until modules exist and assertions execute. The actual CrowLLM pricing schema and OMP benchmark projection remain verification gates.

## Continuous integration

The **Provider tests** workflow runs on pushes, pull requests and manual dispatch.
The shared suite runs on Node 22 and 24; native-host jobs install pinned Pi
0.84.4 and OMP 18.20.3 independently. Until a verified isolated launch matrix
is provided through the repository variable `CROWLLM_HOST_MATRIX`, native
jobs fail explicitly instead of pretending to test a host. No live provider
credentials are needed or passed to the workflow. The matrix is test-only
configuration, not a secret. The initial test-only commit is expected to be
red; do not use continue-on-error to hide missing implementation or setup.
