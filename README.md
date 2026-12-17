# CrowLLM for Pi & OMP

One CrowLLM provider; two native extensions.

**Works *independently* with either Pi or Oh My Pi** *(no, you don't need both)*.

Dynamic model discovery, loads in automatically:
- actual CrowLLM catalog prices & cache rates,
- context windows & output limits,
- tools support,
- reasoning & vision;
- supplemental metadata from OpenRouter:
  - **Benchmark scores** *(intelligence, coding, agentic & capability indices)*, cached locally. Appears in model names in vanilla omp.
- CrowLLM latency,
- success rate & request counts; refreshes before inference, without silently substituting models.

## Install

**Pi**
```sh
pi install git:github.com/cheeseonamonkey/pi-omp-CrowLLM
```

**OMP**
```sh
omp plugin install github:cheeseonamonkey/pi-omp-CrowLLM
```


## Usage:
1. Install with instructions above.
2. Login with your API token on CrowLLM.
3. `/login` and paste your token.
4. Select CrowLLM from the native model picker.
   
Use `/crowllm info` for model details, and `/crowllm refresh` to refresh the catalog.
[Spec](SPEC.md) · [Tests & CI](https://github.com/cheeseonamonkey/pi-omp-CrowLLM/actions)
