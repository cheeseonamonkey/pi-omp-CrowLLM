# CrowLLM for Pi & OMP

One CrowLLM provider; two native extensions.

**Works *independently* with either Pi or Oh My Pi** *(no, you don't need both)*.

Dynamic model discovery, loads in automatically:
- actual CrowLLM catalog prices & cache rates,
- context windows & output limits,
- tools support, reasoning & vision,
- supplemental metadata from OpenRouter & Models.dev,
- **benchmark scores** *(intelligence, coding, agentic & capability indices)* from Artificial Analysis, cached locally (intelligence scores appear in model names),
- CrowLLM latency, success rate & request counts.

Refreshes before inference, without silently substituting models.

## Install

**Pi**
```sh
pi install npm:pi-omp-crowllm
```

**OMP**
```sh
omp plugin install pi-omp-crowllm
```

## Usage

1. Create an [API key on CrowLLM](https://crowllm.com/).
2. In Pi or OMP, run `/login`, select CrowLLM & paste your key.
3. Select a CrowLLM model from the native picker.

For headless use, set `CROWLLM_API_KEY`. Optional: `AA_API_KEY` for [benchmark scores](https://artificialanalysis.ai/data-api) (personal/internal use), `CROWLLM_GROUP` for your token's pricing group, `CROWLLM_FREE_ONLY=1` for zero-rate models.

`/crowllm info` — model details. `/crowllm refresh` — refresh the catalog.

**Preview:** native installation & live inference verification pending. Models with incomplete pricing or limits are excluded.

[Spec](SPEC.md) · [Tests & CI](https://github.com/cheeseonamonkey/pi-omp-CrowLLM/actions)

Built with pure TDD and love.
