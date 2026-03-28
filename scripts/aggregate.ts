import fetch from 'node-fetch';
import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ── Config ──────────────────────────────────────────────────────────
const ROOT = path.resolve(import.meta.dirname, '..');
const SOULS_DIR = path.join(ROOT, 'souls');
const SNAPSHOTS_DIR = path.join(ROOT, 'snapshots');
const INDEX_FILE = path.join(ROOT, 'index.json');
const DELAY_MS = 100; // throttle between API calls

// ── Types ───────────────────────────────────────────────────────────
interface SoulEntry {
  name: string;
  description: string;
  language: string;
  category: string;
  tags: string[];
  source: string;
  sourceUrl: string;
  identifier: string;
  author: string;
  license: string;
}

interface GitHubFile {
  name: string;
  path: string;
  type: 'file' | 'dir';
  download_url?: string;
}

interface GitHubContent {
  content: string;
  encoding: string;
}

// ── Helpers ─────────────────────────────────────────────────────────
function getGitHubToken(): string {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execSync('gh auth token 2>/dev/null', { encoding: 'utf-8' }).trim();
  } catch {
    return '';
  }
}

const GITHUB_TOKEN = getGitHubToken();

async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function githubFetch(url: string): Promise<any> {
  const headers: Record<string, string> = {
    'Accept': 'application/vnd.github.v3+json',
    'User-Agent': 'soul-index-aggregator',
  };
  if (GITHUB_TOKEN) {
    headers['Authorization'] = `Bearer ${GITHUB_TOKEN}`;
  }
  await sleep(DELAY_MS);
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`GitHub API error: ${res.status} ${res.statusText} for ${url}`);
  }
  return res.json();
}

async function githubFetchRaw(url: string): Promise<string> {
  const headers: Record<string, string> = {
    'Accept': 'application/vnd.github.v3.raw',
    'User-Agent': 'soul-index-aggregator',
  };
  if (GITHUB_TOKEN) {
    headers['Authorization'] = `Bearer ${GITHUB_TOKEN}`;
  }
  await sleep(DELAY_MS);
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`GitHub raw fetch error: ${res.status} ${res.statusText} for ${url}`);
  }
  return res.text();
}

/** Detect language based on Chinese character ratio */
function detectLanguage(content: string): string {
  const chineseChars = content.match(/[\u4e00-\u9fff]/g);
  const totalChars = content.replace(/\s/g, '').length;
  if (!totalChars) return 'en';
  const ratio = (chineseChars?.length ?? 0) / totalChars;
  if (ratio > 0.1) return 'zh';
  // Check for Japanese
  const japaneseChars = content.match(/[\u3040-\u309f\u30a0-\u30ff]/g);
  const jpRatio = (japaneseChars?.length ?? 0) / totalChars;
  if (jpRatio > 0.05) return 'ja';
  return 'en';
}

/** Extract name from markdown content */
function extractName(content: string, fallback: string): string {
  const match = content.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : fallback;
}

/** Extract first meaningful line as description */
function extractDescription(content: string, fallback: string): string {
  const lines = content.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#') && !trimmed.startsWith('_') && !trimmed.startsWith('---')) {
      return trimmed.length > 120 ? trimmed.substring(0, 117) + '...' : trimmed;
    }
  }
  return fallback;
}

/** Slugify a string for file paths */
function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'unnamed';
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function writeSoul(entry: SoulEntry, relPath: string, snapshot?: string): void {
  // Write JSON index
  const jsonPath = path.join(SOULS_DIR, relPath + '.json');
  ensureDir(path.dirname(jsonPath));
  fs.writeFileSync(jsonPath, JSON.stringify(entry, null, 2) + '\n');

  // Write snapshot
  if (snapshot) {
    const snapPath = path.join(SNAPSHOTS_DIR, relPath + '.md');
    ensureDir(path.dirname(snapPath));
    fs.writeFileSync(snapPath, snapshot);
  }
}

// ── Source: souls.directory ─────────────────────────────────────────
async function fetchSoulsDirectory(): Promise<SoulEntry[]> {
  console.log('📡 Fetching from souls.directory...');
  const entries: SoulEntry[] = [];
  
  let offset = 0;
  const limit = 100;
  let hasMore = true;

  while (hasMore) {
    try {
      const url = `https://souls.directory/api/souls/search?q=&limit=${limit}&offset=${offset}`;
      const res = await fetch(url);
      if (!res.ok) {
        console.warn(`  ⚠️ souls.directory API returned ${res.status}, stopping pagination`);
        break;
      }
      const data = await res.json() as { souls: any[] };
      
      if (!data.souls || data.souls.length === 0) {
        hasMore = false;
        break;
      }

      for (const raw of data.souls) {
        const handle = raw.installCommand?.match(/\/souls\/([^/]+)\//)?.[1] ?? 'unknown';
        const slug = raw.slug ?? slugify(raw.name);
        const identifier = `${handle}/${slug}`;
        
        // Determine category from tags or default
        const category = raw.category || 'uncategorized';
        
        // Try to fetch the actual content for language detection + snapshot
        let content = '';
        try {
          const mdRes = await fetch(`https://souls.directory/api/souls/${handle}/${slug}.md`);
          if (mdRes.ok) {
            content = await mdRes.text();
          }
          await sleep(50); // slight throttle
        } catch {
          // skip content fetch
        }

        const language = content ? detectLanguage(content) : 'en';
        const description = raw.tagline || extractDescription(content, '');
        
        const entry: SoulEntry = {
          name: raw.name || slug,
          description,
          language,
          category,
          tags: raw.tags || [],
          source: 'souls-directory',
          sourceUrl: `https://souls.directory/souls/${handle}/${slug}`,
          identifier,
          author: handle,
          license: 'unknown',
        };
        
        const relPath = `souls-directory/${slugify(category)}/${slugify(slug)}`;
        writeSoul(entry, relPath, content || undefined);
        entries.push(entry);
      }

      console.log(`  ✅ Fetched ${data.souls.length} souls (offset=${offset})`);
      offset += limit;
      if (data.souls.length < limit) {
        hasMore = false;
      }
    } catch (err) {
      console.warn(`  ⚠️ souls.directory fetch error: ${err}`);
      hasMore = false;
    }
  }
  
  console.log(`  📊 Total from souls.directory: ${entries.length}`);
  return entries;
}

// ── Source: ClawPlay ────────────────────────────────────────────────
async function fetchClawPlay(): Promise<SoulEntry[]> {
  console.log('📡 Fetching from ClawPlay (slicenferqin/clawplay)...');
  const entries: SoulEntry[] = [];
  const BASE = 'https://api.github.com/repos/slicenferqin/clawplay/contents';

  // Get categories from community/
  let communityDirs: GitHubFile[] = [];
  try {
    communityDirs = await githubFetch(`${BASE}/community`) as GitHubFile[];
  } catch (err) {
    console.warn(`  ⚠️ Failed to fetch community dir: ${err}`);
  }

  const paths: string[] = [];
  for (const dir of communityDirs) {
    if (dir.type === 'dir') {
      paths.push(`community/${dir.name}`);
    }
  }
  // Also check translated/
  paths.push('translated');

  for (const basePath of paths) {
    try {
      const files = await githubFetch(`${BASE}/${basePath}`) as GitHubFile[];
      for (const file of files) {
        if (file.type !== 'file' || !file.name.endsWith('.md')) continue;

        const slug = file.name.replace('.md', '');
        const identifier = `${basePath}/${slug}`;
        const category = basePath.replace('community/', '');

        // Fetch content
        let content = '';
        try {
          content = await githubFetchRaw(`${BASE}/${identifier}.md`);
        } catch {
          // skip
        }

        const name = content ? extractName(content, slug.replace(/-/g, ' ')) : slug.replace(/-/g, ' ');
        const description = content ? extractDescription(content, `ClawPlay › ${category}`) : `ClawPlay › ${category}`;
        const language = content ? detectLanguage(content) : 'en';

        const entry: SoulEntry = {
          name,
          description,
          language,
          category,
          tags: [category],
          source: 'clawplay',
          sourceUrl: `https://github.com/slicenferqin/clawplay/blob/main/${identifier}.md`,
          identifier,
          author: 'slicenferqin',
          license: 'MIT',
        };

        const relPath = `clawplay/${slugify(category)}/${slugify(slug)}`;
        writeSoul(entry, relPath, content || undefined);
        entries.push(entry);
      }
    } catch (err) {
      console.warn(`  ⚠️ Failed to fetch ${basePath}: ${err}`);
    }
  }

  console.log(`  📊 Total from ClawPlay: ${entries.length}`);
  return entries;
}

// ── Source: awesome-openclaw-agents ─────────────────────────────────
async function fetchAwesomeAgents(): Promise<SoulEntry[]> {
  console.log('📡 Fetching from awesome-openclaw-agents (mergisi/awesome-openclaw-agents)...');
  const entries: SoulEntry[] = [];
  const BASE = 'https://api.github.com/repos/mergisi/awesome-openclaw-agents/contents';

  // List categories under agents/
  let categoryDirs: GitHubFile[] = [];
  try {
    categoryDirs = await githubFetch(`${BASE}/agents`) as GitHubFile[];
  } catch (err) {
    console.warn(`  ⚠️ Failed to fetch agents dir: ${err}`);
    return entries;
  }

  for (const catDir of categoryDirs) {
    if (catDir.type !== 'dir') continue;
    const category = catDir.name;

    try {
      const agentDirs = await githubFetch(`${BASE}/agents/${category}`) as GitHubFile[];

      for (const agentDir of agentDirs) {
        if (agentDir.type !== 'dir') continue;

        const slug = agentDir.name;
        const identifier = `agents/${category}/${slug}`;

        // Fetch README.md
        let content = '';
        try {
          content = await githubFetchRaw(`${BASE}/${identifier}/README.md`);
        } catch {
          // Try SOUL.md as fallback
          try {
            content = await githubFetchRaw(`${BASE}/${identifier}/SOUL.md`);
          } catch {
            // no content
          }
        }

        const name = content ? extractName(content, slug.replace(/-/g, ' ')) : slug.replace(/-/g, ' ');
        const description = content ? extractDescription(content, `awesome-agents › ${category}`) : `awesome-agents › ${category}`;
        const language = content ? detectLanguage(content) : 'en';

        const entry: SoulEntry = {
          name,
          description,
          language,
          category,
          tags: [category],
          source: 'awesome-agents',
          sourceUrl: `https://github.com/mergisi/awesome-openclaw-agents/tree/main/${identifier}`,
          identifier,
          author: 'mergisi',
          license: 'MIT',
        };

        const relPath = `awesome-agents/${slugify(category)}/${slugify(slug)}`;
        writeSoul(entry, relPath, content || undefined);
        entries.push(entry);
      }
    } catch (err) {
      console.warn(`  ⚠️ Failed to fetch category ${category}: ${err}`);
    }
  }

  console.log(`  📊 Total from awesome-agents: ${entries.length}`);
  return entries;
}

// ── Main ────────────────────────────────────────────────────────────
async function main() {
  console.log('🚀 soul-index aggregator starting...\n');

  // Clean existing data
  if (fs.existsSync(SOULS_DIR)) fs.rmSync(SOULS_DIR, { recursive: true });
  if (fs.existsSync(SNAPSHOTS_DIR)) fs.rmSync(SNAPSHOTS_DIR, { recursive: true });
  ensureDir(SOULS_DIR);
  ensureDir(SNAPSHOTS_DIR);

  const allEntries: SoulEntry[] = [];

  // Fetch from all sources (continue on failure)
  try {
    const sdEntries = await fetchSoulsDirectory();
    allEntries.push(...sdEntries);
  } catch (err) {
    console.error(`❌ souls.directory failed completely: ${err}`);
  }

  try {
    const cpEntries = await fetchClawPlay();
    allEntries.push(...cpEntries);
  } catch (err) {
    console.error(`❌ ClawPlay failed completely: ${err}`);
  }

  try {
    const aaEntries = await fetchAwesomeAgents();
    allEntries.push(...aaEntries);
  } catch (err) {
    console.error(`❌ awesome-agents failed completely: ${err}`);
  }

  // Write index.json
  fs.writeFileSync(INDEX_FILE, JSON.stringify(allEntries, null, 2) + '\n');

  console.log(`\n✨ Done! Total souls indexed: ${allEntries.length}`);
  console.log(`   📁 souls/     — ${allEntries.length} JSON index files`);
  console.log(`   📁 snapshots/ — content snapshots`);
  console.log(`   📄 index.json — aggregated index`);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
