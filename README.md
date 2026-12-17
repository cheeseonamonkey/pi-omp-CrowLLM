# CrowLLM for Pi & OMP

One CrowLLM provider; two native extensions.

**Works *independently* with either Pi or Oh My Pi** *(you don't need both)*.

- Dynamic model discovery, actual CrowLLM catalog prices & cache rates.
- Context/output limits, tools, reasoning & vision; supplemental metadata from OpenRouter and Models.dev.
- **Benchmark scores** (intelligence, coding, agentic & capability indices), cached locally. Intelligence scores appear in model names in vanilla omp.
- CrowLLM latency, success rate & request counts; refreshes before inference, without silently substituting models.

## Installation (preview)

**Pi**
```sh
pi install git:github.com/cheeseonamonkey/pi-omp-CrowLLM
```

**OMP**
```sh
omp plugin install github:cheeseonamonkey/pi-omp-CrowLLM
```

While the repository is private, GitHub authentication is required.

Set `CROWLLM_API_KEY` in your environment & launch your harness. Optional: `AA_API_KEY` for [Artificial Analysis](https://artificialanalysis.ai/data-api) scores (personal/internal use); `CROWLLM_GROUP` for your token's pricing group; `CROWLLM_FREE_ONLY=1` for verified zero-rate models.

Select CrowLLM from the native model picker. Use `/crowllm info` for model details & `/crowllm refresh` to refresh the catalog.

**Preview:** shared tests pass; native installation/inference still needs verification. Models with incomplete prices or limits are excluded. Public rates may differ from your account's effective rates.

[Spec](SPEC.md) · [Tests & CI](https://github.com/cheeseonamonkey/pi-omp-CrowLLM/actions)
