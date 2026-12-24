# CrowLLM for Pi & OMP

[![npm version](https://img.shields.io/npm/v/pi-omp-crowllm)](https://www.npmjs.com/package/pi-omp-crowllm)
[![npm downloads](https://img.shields.io/npm/dm/pi-omp-crowllm)](https://www.npmjs.com/package/pi-omp-crowllm)

One CrowLLM provider; two native extensions.

**Designed for independent use with either [Pi](https://github.com/earendil-works/pi) or [Oh My Pi](https://github.com/can1357/oh-my-pi)** *(no, you don't need both)*.

Dynamic model discovery, loads in automatically:
- actual CrowLLM catalog prices & cache rates,
- context windows & output limits,
- tools support, reasoning & vision,
- supplemental metadata from OpenRouter & Models.dev,
- **benchmark scores** *(intelligence, coding, agentic & capability indices)* from Artificial Analysis, cached locally (intelligence scores appear in model names),
- CrowLLM latency, success rate & request counts.

Refreshes before inference, without silently substituting models.

## Install

### **[Pi](https://github.com/earendil-works/pi)**
```sh
pi install npm:pi-omp-crowllm
```

### **[OMP](https://github.com/can1357/oh-my-pi)**
```sh
omp plugin install pi-omp-crowllm
```

## Usage

1. Create an [API key on CrowLLM](https://crowllm.com/).
2. In [Pi](https://github.com/earendil-works/pi) or [OMP](https://github.com/can1357/oh-my-pi), run `/login`, select CrowLLM & paste your key.
3. Select a CrowLLM model from the native picker.

For headless use, set `CROWLLM_API_KEY`. Optional: `AA_API_KEY` for [benchmark scores](https://artificialanalysis.ai/data-api) (personal/internal use), `CROWLLM_GROUP` for your token's pricing group, `CROWLLM_FREE_ONLY=1` for zero-rate models.

`/crowllm info` — model details. The catalog refreshes automatically in the background on startup and before inference; there is no refresh command.

**Preview:** native installation & live inference verification pending. Every roster chat model is shown; models without gateway pricing or limits use the native host defaults (128k context, 16k max output, zero cost).

[Architecture](SPEC.md)

<br/>

---

OMP:

<img width="1348" height="439" alt="Screenshot_2026-12-17_14-45-11" src="https://github.com/user-attachments/assets/0327cf3c-a9ed-43fc-a37c-89e0471fdac8" />

![](https://cheeseonamonkey.goatcounter.com/count?p=/readme/pi-omp-CrowLLM)

Pi:

<img width="784" height="481" alt="Screenshot_2026-12-17_22-08-38" src="https://github.com/user-attachments/assets/c822e841-da44-407e-8ade-91ddd9e2909c" />


