# CrowLLM for Pi & OMP

A dynamic CrowLLM provider for Pi & Oh My Pi. One implementation, two adapters.

- Fetches the actual model catalog & pricing rather than maintaining a static list.
- Supplements model metadata with OpenRouter & Models.dev (cached).
- Preserves model identity across sessions; removed models shouldn't silently become different models.

## Installation

**Not installable yet.** The shared core is implemented; native integration & live pricing are still pending.

To try the current development checkout:

```sh
git clone https://github.com/cheeseonamonkey/pi-crowllm-provider.git
cd pi-crowllm-provider
npm test
```

Node 22.18+; no additional runtime dependencies.

## Development

`npm test` — shared contracts.

`npm run test:host` — native Pi/OMP tests (requires an isolated launch matrix).

[Spec](SPEC.md) · [CI](https://github.com/cheeseonamonkey/pi-crowllm-provider/actions)
