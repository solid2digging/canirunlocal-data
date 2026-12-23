# CanIRunLocal data

The model and hardware data behind [CanIRunLocal](https://canirunlocal.si), a free checker that tells you which local LLMs fit on your GPU or Mac, at which quantization, and roughly how fast they would run.

The site's code is not in this repository. This repository holds only the data the site serves publicly, so anyone can check the numbers, reuse them, or point out mistakes.

## Files

| File | What it holds | Source on the live site |
| --- | --- | --- |
| [`data/models.json`](data/models.json) | 193 language models: parameter counts, tasks, context length, and the download size of each quantization | <https://canirunlocal.si/models.json> |
| [`data/runtimes.json`](data/runtimes.json) | Hugging Face repositories and file sizes for the same models in GGUF (llama.cpp, LM Studio), MLX and vLLM formats | <https://canirunlocal.si/runtimes.json> |
| [`data/hardware.json`](data/hardware.json) | 93 hardware configurations: memory capacity and peak memory bandwidth for GPUs, Macs, Ryzen AI Max, DGX Spark and multi-node clusters | The hardware list inside <https://canirunlocal.si/app.js>, exported by [`scripts/extract_hardware.mjs`](scripts/extract_hardware.mjs) |

A [GitHub Action](.github/workflows/sync.yml) refreshes these files from the live site once a week and commits only when something changed. You can also run it by hand.

## Data dates

- `models.json`: `data_date` 2026-12-21
- `runtimes.json`: `data_date` 2026-12-04
- `hardware.json`: exported from the live site on 2026-12-23 (the file has no date field of its own)

## `data/models.json`

Top level:

| Field | Meaning |
| --- | --- |
| `data_date` | Date the model data was last checked |
| `source` | Where sizes come from and how they are measured |
| `models` | Array of model entries |

Each model entry:

| Field | Meaning |
| --- | --- |
| `tag` | Model identifier, usually the Ollama library tag (for example `llama3.2:1b`). Models without an Ollama entry use an `hf.co/<repo>:<QUANT>` style tag |
| `name` | Display name |
| `family` | Model maker or family |
| `params_b` | Total parameters, in billions |
| `active_params_b` | Active parameters per token for mixture-of-experts models, in billions; `null` for dense models |
| `uses`, `tasks` | What the model is used for (chat, coding, reasoning, vision, and so on) |
| `primary_task` | Main task, used to group models on the site |
| `max_context_k` | Maximum context length, in thousands of tokens |
| `default_quant` | Quantization of the default Ollama tag, or a note when there is no local Ollama download |
| `quants` | Map of quantization name to `{ weights_gb, ollama_tag, size_source }`. `weights_gb` is the download size in GB, `ollama_tag` is the tag to pull, and `size_source` is `ollama.com` or `huggingface.co` |
| `hf_only` | Present and `true` when the model has no Ollama download; sizes are then in `runtimes.json` |
| `fit_runtime` | Present when the fit is judged for a specific runtime, for example `llamacpp` |
| `ollama_mac_only` | Present and `true` when the Ollama build runs only on Macs |

## `data/runtimes.json`

Top level: `data_date`, `source`, and `models`, an object keyed by the same `tag` as in `models.json`.

Each value:

| Field | Meaning |
| --- | --- |
| `official` | The model maker's Hugging Face repository |
| `gguf` | GGUF files for llama.cpp and LM Studio: `repo` (Hugging Face repository) and `quants` (quantization name to file size in GB). Some entries add `repos` (a separate repository per quantization), `extra` (extra quantizations listed), `runtimes` (which runtimes can load them) or `engram_gb` (size of a separate Engram file per quantization). `null` when no GGUF was found |
| `mlx` | MLX builds for Apple Silicon, keyed by bit width (`4bit`, `8bit`), each with `repo` and `gb` |
| `vllm` | List of vLLM-loadable repositories, each with `repo`, `kind` (for example `official`, `FP8`, `AWQ`, `GPTQ-Int4`) and `gb` |

## `data/hardware.json`

Top level: `source`, `notes`, `count`, and `hardware`, an array of configurations.

| Field | Meaning |
| --- | --- |
| `name` | Configuration name as shown in the checker, including memory size |
| `device` | Device name without the memory size |
| `group` | Group in the checker's hardware picker (NVIDIA, AMD, Intel Arc, AMD Ryzen AI Max, Apple, Mac Studio, DGX Spark / GB10, Clusters) |
| `vendor` | NVIDIA, AMD, Intel or Apple |
| `memory_gb` | Sticker memory capacity in GB (VRAM for discrete GPUs, unified memory otherwise). Single machines only |
| `memory_gb_per_node`, `memory_gb_total` | For multi-node clusters: memory of one node and of all nodes together |
| `memory_type` | `VRAM`, `unified memory`, `unified system memory (LPDDR5X)` or `pooled unified memory` |
| `bandwidth_gbs` | Peak memory bandwidth in GB/s, from the vendor's specifications. For clusters this is the per-node figure |
| `unified_memory` | `true` when CPU and GPU share one memory pool |
| `nodes` | Number of machines (1 for single machines) |
| `page` | The configuration's page on canirunlocal.si, or `null` when it has none |

Memory capacities and bandwidths are the manufacturers' published specifications.

## How fit and speed estimates work

These are estimates, not benchmarks. The full explanation is on [How we estimate](https://canirunlocal.si/how-we-estimate).

**Fit.** Memory needed is the quantization's download size plus an allowance for about 8,192 tokens of context (0.6 GB plus 0.05 GB per billion parameters, up to 70B; mixture-of-experts models use half of that parameter term; vision models add 0.35 GB for one image). A separate Engram file, where a model has one, is counted with the weights.

That total is compared with usable memory, which is less than the sticker capacity:

- Macs: about 67% of unified memory below 32 GB, about 75% at 32 GB and above (the macOS GPU wired-memory limit).
- DGX Spark: about 85% of memory.
- Ryzen AI Max+ 395: 75% of memory (AMD Variable Graphics Memory).
- Discrete GPUs: capacity minus 0.5 GB for the driver.

The checker picks the highest-quality quantization that fits. A fit with under 1 GB spare is labeled tight.

**Speed.** Speeds are estimates from memory bandwidth, not benchmarks. Generating one token means rereading the weights, so the estimate is roughly bandwidth divided by the bytes read per token. A dense model rereads the whole file; a mixture-of-experts model rereads the active part, counted double to keep the estimate on the cautious side.

- Discrete GPUs and Ryzen AI Max: bandwidth × 0.6 / active GB.
- One Apple Silicon Mac: 1 / (active GB / (bandwidth × 0.85) + 0.002 s), calibrated against measured MLX decode on a base M4.
- DGX Spark: 0.75 of bandwidth for dense models, 1.15 for mixture-of-experts models.

Real speeds depend on the runtime, settings, context length and drivers. Long chats run slower than short ones.

## License

The data in `data/` is licensed under [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). See [LICENSE](LICENSE).

The script in `scripts/` and the workflow in `.github/workflows/` are licensed under the [MIT License](LICENSE-MIT).

Model names, repository names and hardware specifications belong to their respective owners; the license covers this compilation of the data.

## How to cite

Please credit CanIRunLocal with a link, for example:

> CanIRunLocal data, https://github.com/solid2digging/canirunlocal-data (CC BY 4.0), from https://canirunlocal.si

## Report a wrong entry

If a size, tag, hardware spec or other value looks wrong, please [open an issue](https://github.com/solid2digging/canirunlocal-data/issues) with the model or hardware name, the value you think is wrong, and a source if you have one.
