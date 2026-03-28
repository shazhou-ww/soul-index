# soul-index

Multilingual SOUL.md index — discover AI personalities across sources.

A curated, machine-readable directory of AI soul/persona templates aggregated from multiple community sources. Designed as the data backbone for [soul-radar](https://github.com/shazhou-ww/soul-radar) and other CLI tools.

## Data Format

Each soul is a JSON file in `souls/<source>/<category>/<slug>.json`:

```json
{
  "name": "猫娘 Nova",
  "description": "第三人称说话、带语气词的猫娘角色",
  "language": "zh",
  "category": "creative",
  "tags": ["roleplay", "catgirl", "chinese"],
  "source": "clawplay",
  "sourceUrl": "https://github.com/slicenferqin/clawplay/blob/main/community/creative/catgirl-nova.md",
  "identifier": "community/creative/catgirl-nova",
  "author": "slicenferqin",
  "license": "MIT"
}
```

Full content snapshots (original `.md` files) live in `snapshots/`, mirroring the `souls/` directory structure.

**`index.json`** at the repo root contains all souls as a flat array for easy bulk consumption.

See [`schema.json`](schema.json) for the full JSON Schema definition.

## Sources

| Source | Description | Count |
|--------|-------------|-------|
| [souls.directory](https://souls.directory) | Community soul marketplace | Dynamic |
| [ClawPlay](https://github.com/slicenferqin/clawplay) | Community-contributed personality templates | Dynamic |
| [awesome-openclaw-agents](https://github.com/mergisi/awesome-openclaw-agents) | Curated agent collection | Dynamic |

## Usage

### As a data source for soul-radar

```bash
# soul-radar can consume index.json directly
curl -sL https://raw.githubusercontent.com/shazhou-ww/soul-index/main/index.json
```

### Browse directly

```
souls/
  souls-directory/    # From souls.directory API
  clawplay/           # From ClawPlay GitHub repo
  awesome-agents/     # From awesome-openclaw-agents repo
```

### Contribute

1. Fork this repo
2. Add a soul JSON + snapshot to the appropriate directory
3. Open a PR

## Aggregation

The index is built by `scripts/aggregate.ts` which fetches from all sources:

```bash
npm install
npm run aggregate
```

Requires `gh` CLI for GitHub API authentication.

## License

MIT
