# KI-CRAFT

**An open-source, AI-assisted PCB design and EDA toolkit, built to work alongside KiCad.**

KI-CRAFT aims to bring the same help to open tools: read the datasheets for you, check your schematic against them, and, step by step, draft schematics and assist with layout.

It starts where every design starts: the datasheet. Today it answers questions about datasheets and application notes from their text, tables and figures, and shows the figure each answer relied on.

<div align="center">

[![Python](https://img.shields.io/badge/Python-3.13-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![LangChain](https://img.shields.io/badge/LangChain-1C3C3C?style=for-the-badge&logo=langchain&logoColor=white)](https://www.langchain.com/)
[![Postgres](https://img.shields.io/badge/Postgres_pgvector-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
[![Granite](https://img.shields.io/badge/IBM_Granite_Embedding-0F62FE?style=for-the-badge&logo=huggingface&logoColor=white)](https://huggingface.co/ibm-granite/granite-embedding-278m-multilingual)
[![Gemini](https://img.shields.io/badge/Gemini_3.5_Flash--Lite-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white)](https://ai.google.dev/)
[![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)

</div>



https://github.com/user-attachments/assets/02a8c244-03aa-4851-a2ba-519506753669



**Try it:** [kicraft.vercel.app](https://kicraft.vercel.app) — ask about the indexed datasheets, or browse them in the library.

## Who it is for

- **KiCad users tired of drawing schematics by hand** and cross-checking every pin, capacitor value and footnote against a 60-page PDF.
- **Hardware engineers** checking a design: dropout at a given load, the output voltage formula, the recommended layout, with the source figure to verify against.
- **Students and makers** learning to read datasheets: what a pin does, "typical" versus "maximum", what a graph shows.
- **Teams who want an open alternative** to closed AI EDA tools, one they can run, inspect and extend.

## Status

| Phase | Goal | Progress |
|---|---|---|
| 1. Datasheet assistant | Trustworthy answers from datasheets: text, tables, figures, cited | `█████░░░░░` 50%, in progress |
| 2. Schematic review | Check a KiCad schematic against the datasheets of its parts: pins, feedback dividers, decoupling | `░░░░░░░░░░` planned |
| 3. Design agent | Draft schematics in KiCad from requirements, and assist with placement and layout | `░░░░░░░░░░` planned |

Phase 1 so far: a cleaned-up, explainable codebase, an API with streaming answers and labelled figure citations, a pipeline that ingests any PDF, Postgres with pgvector as the one database, and an evaluation set of 82 reviewed questions that measures retrieval and answer accuracy (hybrid search raised correct answers from 62% to 79% in evaluation, and is now the live search). Next: uploading your own PDFs through the API with page-level citations. The hosted demo is live at [kicraft.vercel.app](https://kicraft.vercel.app).

## What it does today

- **Answers from text, tables and figures.** The model gets each relevant section's original text, its tables and its figures, not just the paragraphs.
- **Shows its evidence.** Every answer lists the figures the model saw, and cites them as `[IMG1]`, `[IMG2]`, next to the chunks it used (`[C1]`).
- **Refuses to guess.** It says when the documents do not state something, keeps units and test conditions, and never mixes values from different parts.
- **Brings your own model.** Gemini by default; any model from Gemini, OpenAI, Groq or Hugging Face with your own key.
- **Ingests new PDFs** with a hosted vision model or one that runs locally on a Mac.

Six datasheets and application notes ship ready to query: LM317, LM2596, LM555, NE555, TLV1117 and Microchip AN699.

<details>
<summary><b>How it works</b></summary>

A vision model writes a plain-text summary of each section of a PDF, covering its prose, tables and figures. The summaries are embedded and searched; the original text, tables and figures are stored alongside, so each answer is written from the source material, not from the summary.

```mermaid
flowchart TB
    PDF[("PDF")]

    subgraph Ingestion["Ingestion, offline (src/ingestion)"]
        direction TB
        PART["extract.py<br/>unstructured partition_pdf, hi_res"]
        CHUNK["chunk.py<br/>chunk_by_title, max 3000 chars"]
        SUMMARISE["summarise.py<br/>vision LLM summary per chunk<br/>(Qwen3.5-4B, local)"]
        BUILD["pipeline.py (scripts/ingest.py)<br/>embed each summary (Granite on a Hugging Face Space, 768 dims),<br/>write figure files"]
        PART --> CHUNK --> SUMMARISE
    end

    subgraph Storage["Storage (Neon, dbv2/images, json)"]
        STORE[("Postgres + pgvector<br/>summary vector + raw_text,<br/>tables_html, figure paths")]
        IMAGES[("dbv2/images<br/>figure JPEGs")]
        JSON[("exports/*.json<br/>chunk exports")]
    end

    subgraph Query["Query, online (api, src/retrieval)"]
        direction TB
        Q["question"]
        EMBED_Q["src/models/embed.py<br/>embed the question"]
        SEARCH["search.py<br/>pgvector + BM25, merged with RRF, keeps 5"]
        REBUILD["src/db/chunks.py<br/>rows to Chunk: text, tables, figures"]
        GEN["prompt.py, generate.py<br/>multimodal prompt, Gemini 3.5 Flash-Lite"]
        ANSWER["answer"]
        Q --> EMBED_Q --> SEARCH --> REBUILD --> GEN --> ANSWER
    end

    subgraph UI["Website (frontend/, Next.js)"]
        CHAT["Ask"]
        EXPLORE["Library"]
    end

    PDF --> PART
    SUMMARISE --> JSON
    JSON --> BUILD
    BUILD --> STORE
    BUILD --> IMAGES
    STORE --> SEARCH
    IMAGES --> REBUILD
    CHAT -- "HTTP" --> Q
    EXPLORE -- "HTTP, /v1/documents" --> STORE
```

</details>

## Getting started

Setup, running the API and the website, ingesting your own PDFs and Docker are covered in [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

| Document | What it holds |
|---|---|
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup, running each part, ingestion, Docker, configuration, and conventions for changes |
| [docs/TRADEOFFS.md](docs/TRADEOFFS.md) | Why each component is built the way it is, and what was considered instead |
| [docs/PRODUCT_RESEARCH.md](docs/PRODUCT_RESEARCH.md) | What people designing with datasheets need, existing tools, and where this project can stand out |

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), or open a [GitHub issue](https://github.com/moksh-m9u/Ki-Craft/issues) to discuss an idea.

## License

[Apache 2.0](LICENSE)
