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
or
```
pi install git:github.com/cheeseonamonkey/pi-omp-CrowLLM
```

**OMP**
```sh
omp plugin install pi-omp-crowllm
```
or
```
omp install git:github.com/cheeseonamonkey/pi-omp-CrowLLM
```

## Usage

1. Create an [API key on CrowLLM](https://crowllm.com/).
2. In Pi or OMP, run `/login`, select CrowLLM & paste your key.
3. Select a CrowLLM model from the native picker.

For headless use, set `CROWLLM_API_KEY`. Optional: `AA_API_KEY` for [benchmark scores](https://artificialanalysis.ai/data-api) (personal/internal use), `CROWLLM_GROUP` for your token's pricing group, `CROWLLM_FREE_ONLY=1` for zero-rate models.

`/crowllm info` — model details. `/crowllm refresh` — refresh the catalog.


<img width="1348" height="439" alt="Screenshot_2026-12-17_14-45-11" src="https://github.com/user-attachments/assets/89ecc7a9-9980-4c59-a8e7-4bbc2b2edd51" />



<br />

---

[Spec](SPEC.md) · [Tests & CI](https://github.com/cheeseonamonkey/pi-omp-CrowLLM/actions)

Built with pure TDD and love.
