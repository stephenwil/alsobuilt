import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import {
  CATEGORIES_PATH,
  OTHER_CATEGORY_OPTION,
  loadCategories,
  syncCategories
} from './sync-categories.mjs';

const CATEGORIES = loadCategories();
const ALLOWED_CATEGORIES = new Set(CATEGORIES.map((c) => c.slug));

const ALLOWED_ARCH = new Set(['Desktop', 'CLI', 'Web', 'Browser', 'SDK', 'Mobile']);
const ALLOWED_MODEL = new Set(['Standalone', 'Local LLM', 'Hybrid', 'Cloud API']);
const ALLOWED_STAGE = new Set(['Prod', 'Beta', 'Proto', 'Lesson']);
const ALLOWED_TRAITS = new Set([
  'local-first',
  'mcp',
  'voice',
  'markdown',
  'multi-agent',
  'browser',
  'cli',
  'rust',
  'python',
  'typescript',
  'open-weights',
  'self-hosted',
  'mobile',
  'rag',
  'realtime',
  'hardware',
  'gamedev',
  '3d-webgl',
  'audio-synth'
]);

const TRAIT_KEYWORDS = {
  'local-first': /\b(local|offline|on-device|private|ollama|llama\.cpp|gguf|ggml|sqlite)\b/i,
  mcp: /\b(mcp|model context protocol)\b/i,
  voice: /\b(voice|audio|speech|whisper|tts|stt|dictation|transcrib)\b/i,
  markdown: /\b(markdown|obsidian|notes|wiki|knowledge)\b/i,
  'multi-agent': /\b(multi-agent|swarm|orchestrat|workflow|crew|handoff)\b/i,
  browser: /\b(browser|playwright|chromium|chrome|cdp|extension|web agent)\b/i,
  cli: /\b(cli|terminal|tui|shell|command-line|tmux)\b/i,
  rust: /\b(rust|cargo|candle|ratatui)\b/i,
  python: /\b(python|fastapi|pytorch|pydantic)\b/i,
  typescript: /\b(typescript|tsx)\b/i,
  'open-weights': /\b(open-weights|gguf|ollama|llama|qwen|mistral|vllm|mlx)\b/i,
  'self-hosted': /\b(self-hosted|selfhost|docker-compose|dockerfile)\b/i,
  mobile: /\b(mobile|ios|android|iphone|swiftui|react native)\b/i,
  rag: /\b(rag|vector|embedding|retriev|knowledge graph|graphrag|semantic search)\b/i,
  realtime: /\b(realtime|real-time|webrtc|streaming|live|low-latency)\b/i,
  hardware: /\b(hardware|can\s?bus|obd|automotive|esp32|embedded|firmware|serial|robotics|iot|pcb)\b/i,
  gamedev: /\b(game|gamedev|fantasy console|cartridge|retro|pixel|sprite|tilemap|godot|bevy)\b/i,
  '3d-webgl': /\b(3d|webgl|webgpu|three\.?js|shader|blender|cad|stl|3mf)\b/i,
  'audio-synth': /\b(synth|synthesizer|midi|dsp|webaudio|audioworklet|wavetable|daw)\b/i
};

const KNOWN_ACRONYMS = new Set([
  'ai', 'api', 'can', 'cli', 'dbc', 'dsp', 'esp32', 'gb', 'gui', 'http', 'ide',
  'iot', 'js', 'llm', 'llms', 'mcp', 'midi', 'mlx', 'obd', 'os', 'pcb', 'rag',
  'sdk', 'sql', 'stt', 'ts', 'tts', 'tui', 'ui', 'usb', 'wasm', 'webgl', '3d'
]);

function titleCaseSlug(slug) {
  return String(slug || '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (KNOWN_ACRONYMS.has(lower)) return lower.toUpperCase();
      return word[0].toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function resolveDisplayName(explicitName, issueTitle, repoName) {
  const cleanExplicit = String(explicitName || '').replace(/\s+/g, ' ').trim();
  if (cleanExplicit.length >= 2) return cleanExplicit.slice(0, 64);

  const fromTitle = String(issueTitle || '')
    .replace(/^\[submit\]:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (fromTitle.length >= 2) return fromTitle.slice(0, 64);

  const formatted = /[-_]/.test(repoName) ? titleCaseSlug(repoName) : repoName;
  return formatted.slice(0, 64);
}

function parseIssueForm(body) {
  const sections = {};
  const lines = String(body || '').split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    const m = line.match(/^###\s+(.+?)\s*$/);
    if (m) {
      current = m[1].trim().toLowerCase();
      sections[current] = [];
    } else if (current) {
      sections[current].push(line);
    }
  }
  const out = {};
  for (const [k, v] of Object.entries(sections)) {
    const val = v.join('\n').trim();
    out[k] = val === '_No response_' ? '' : val;
  }
  return out;
}

const ALLOWED_PRICE = new Set(['Free', 'Freemium', 'Paid', 'Subscription']);

export function parseAppStoreUrl(raw) {
  const m = String(raw || '').match(/https?:\/\/apps\.apple\.com\/[^\s]*?id(\d{5,})/i);
  if (!m) {
    if (String(raw || '').trim()) throw new Error(`"${raw}" is not an App Store URL. Expected https://apps.apple.com/.../id123456789.`);
    return null;
  }
  return { id: m[1], url: `https://apps.apple.com/app/id${m[1]}` };
}

export function parsePlayStoreUrl(raw) {
  const m = String(raw || '').match(/https?:\/\/play\.google\.com\/store\/apps\/details\?(?:[^\s#]*&)?id=([A-Za-z0-9_.]+)/i);
  if (!m) {
    if (String(raw || '').trim()) throw new Error(`"${raw}" is not a Google Play URL. Expected https://play.google.com/store/apps/details?id=com.example.app.`);
    return null;
  }
  return { id: m[1], url: `https://play.google.com/store/apps/details?id=${m[1]}` };
}

function mapLicense(spdx) {
  const s = (spdx || '').toUpperCase();
  if (s.startsWith('MIT')) return 'MIT';
  if (s.startsWith('APACHE')) return 'Apache-2';
  if (s.startsWith('AGPL')) return 'AGPL';
  if (s.startsWith('GPL')) return 'GPL-3';
  if (s.startsWith('BSD')) return 'BSD-3';
  if (s.startsWith('ISC')) return 'ISC';
  return 'Source';
}

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function clamp(v, lo, hi) {
  return Number(Math.max(lo, Math.min(hi, v)).toFixed(2));
}

function hashFloat(seed, offset) {
  let h = 2166136261 ^ offset;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

async function main() {
  const issueBody = process.env.ISSUE_BODY || '';
  if (!issueBody.trim()) {
    throw new Error('ISSUE_BODY env var is empty.');
  }

  const fields = parseIssueForm(issueBody);
  const rawRepo = (fields['github repository url (optional)'] || fields['github repository url'] || '').trim();
  const rawAppStore = (fields['app store url (optional)'] || '').trim();
  const rawPlayStore = (fields['google play url (optional)'] || '').trim();
  const rawPrice = (fields['pricing (apps only, optional)'] || '').trim();

  const match = rawRepo.match(/https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  if (rawRepo && !match) {
    throw new Error(`Could not find a valid GitHub repository URL in "${rawRepo}". Expected https://github.com/owner/repo.`);
  }
  const appStore = parseAppStoreUrl(rawAppStore);
  const playStore = parsePlayStoreUrl(rawPlayStore);
  if (!match && !appStore && !playStore) {
    throw new Error('Please provide at least one of: a GitHub repository URL, an App Store URL, or a Google Play URL.');
  }
  const price = ALLOWED_PRICE.has(rawPrice) ? rawPrice : undefined;

  let category = (fields['category'] || '').trim();
  const arch = (fields['architecture / form factor'] || '').trim();
  const model = (fields['model runtime'] || '').trim();
  const stage = (fields['project stage'] || '').trim();

  let newCategoryEntry = null;
  if (category === OTHER_CATEGORY_OPTION || category.toLowerCase().startsWith('other')) {
    const rawSuggested = (fields['suggested new category (only if category = other)'] || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawSuggested) {
      throw new Error(
        'You selected "other" for Category — please enter a name in "Suggested New Category" (or pick an existing category).'
      );
    }
    const derivedSlug = slugify(rawSuggested);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(derivedSlug) || derivedSlug.length < 2) {
      throw new Error(`Suggested category "${rawSuggested}" could not be turned into a valid kebab-case slug.`);
    }
    if (ALLOWED_CATEGORIES.has(derivedSlug)) {
      category = derivedSlug;
    } else {
      const displayName = rawSuggested.includes('-') && !rawSuggested.includes(' ')
        ? rawSuggested
            .split('-')
            .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
            .join(' ')
            .slice(0, 64)
        : rawSuggested.slice(0, 64);
      category = derivedSlug;
      newCategoryEntry = {
        slug: derivedSlug,
        name: displayName,
        description: `Open-source ${displayName.toLowerCase()} projects, tools, and libraries`
      };
    }
  } else if (!ALLOWED_CATEGORIES.has(category)) {
    throw new Error(`Invalid category "${category}".`);
  }

  if (!ALLOWED_ARCH.has(arch)) throw new Error(`Invalid architecture "${arch}".`);
  if (!ALLOWED_MODEL.has(model)) throw new Error(`Invalid model runtime "${model}".`);
  if (!ALLOWED_STAGE.has(stage)) throw new Error(`Invalid stage "${stage}".`);

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'alsobuilt-issue-to-pr'
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  let repo = null;
  if (match) {
    const owner = match[1];
    const repoName = match[2].replace(/\.git$/i, '');
    const res = await fetch(`https://api.github.com/repos/${owner}/${repoName}`, { headers });
    if (!res.ok) {
      throw new Error(`GitHub API returned ${res.status} for ${owner}/${repoName}. Make sure the repository is public.`);
    }
    repo = await res.json();
    if (repo.private) {
      throw new Error(`Repository ${repo.full_name} is private and cannot be added to the public catalog.`);
    }
  }

  // App Store metadata via Apple's public lookup API (Google Play has no official public API)
  let appInfo = null;
  if (appStore) {
    const res = await fetch(`https://itunes.apple.com/lookup?id=${appStore.id}`);
    if (res.ok) {
      const data = await res.json();
      appInfo = data?.results?.[0] ?? null;
    }
    if (!appInfo && !repo) {
      throw new Error(`Could not find App Store app ${appStore.id}. Check the App Store URL.`);
    }
  }

  const baseName = repo?.name || appInfo?.trackName || fields['project display name (optional)'] || process.env.ISSUE_TITLE?.replace(/^\[submit\]:?\s*/i, '') || playStore?.id || '';
  const slug = slugify(baseName);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(`Derived slug "${slug}" is invalid.`);
  }

  // Prevent duplicates across categories
  const variantsRoot = path.resolve(process.cwd(), 'variants');
  for (const dir of fs.readdirSync(variantsRoot)) {
    const dirPath = path.join(variantsRoot, dir);
    if (!fs.statSync(dirPath).isDirectory()) continue;
    for (const file of fs.readdirSync(dirPath)) {
      if (!file.endsWith('.yaml')) continue;
      const existing = yaml.load(fs.readFileSync(path.join(dirPath, file), 'utf8'));
      const norm = (u) => String(u || '').toLowerCase().replace(/\/+$/, '');
      if (
        existing?.slug === slug ||
        (repo && norm(existing?.repo) === norm(repo.html_url)) ||
        (appStore && String(existing?.appStore || '').includes(`id${appStore.id}`)) ||
        (playStore && String(existing?.playStore || '').includes(`id=${playStore.id}`))
      ) {
        throw new Error(`Project is already listed in variants/${dir}/${file}.`);
      }
    }
  }

  const displayName = resolveDisplayName(
    fields['project display name (optional)'],
    process.env.ISSUE_TITLE || '',
    repo?.name || appInfo?.trackName || baseName
  );

  const appDescription = String(appInfo?.description || '').split(/\r?\n/)[0];
  let tagline = (fields['one-line tagline (optional)'] || repo?.description || appDescription || '').replace(/\s+/g, ' ').trim();
  if (tagline.length < 12) {
    tagline = repo
      ? `${displayName} — open-source ${category.replace(/-/g, ' ')} project (${repo.language || 'Open Source'})`
      : `${displayName} — ${category.replace(/-/g, ' ')} app${appInfo?.primaryGenreName ? ` (${appInfo.primaryGenreName})` : ''}`;
  }
  if (tagline.length > 180) {
    tagline = `${tagline.slice(0, 177).trimEnd()}...`;
  }

  const platforms = [appStore && 'iOS', playStore && 'Android'].filter(Boolean).join(' + ');
  const stack = (fields['primary stack (optional)'] || repo?.language || platforms || 'Open Source').trim().slice(0, 80);
  const rawSpdx = repo?.license?.spdx_id || '';
  const licenseDetected = Boolean(rawSpdx && rawSpdx.toUpperCase() !== 'NOASSERTION');
  const license = repo ? mapLicense(rawSpdx) : 'Proprietary';

  // Respect submitter-provided traits; only run prose keyword fallback when left blank
  const traitSet = new Set();
  const manualRaw =
    fields['traits (optional, comma-separated)'] ||
    fields['extra traits (optional, comma-separated)'] ||
    '';
  for (const part of manualRaw.split(/[,\s]+/)) {
    const t = part.trim().toLowerCase();
    if (ALLOWED_TRAITS.has(t)) traitSet.add(t);
  }
  const hasManualTraits = traitSet.size > 0;

  // High-confidence structural signals (exact GitHub primary language / form factor / runtime)
  const primaryLang = String(repo?.language || '').toLowerCase();
  if (primaryLang === 'typescript') traitSet.add('typescript');
  if (primaryLang === 'rust') traitSet.add('rust');
  if (primaryLang === 'python') traitSet.add('python');
  if (arch === 'CLI') traitSet.add('cli');
  if (arch === 'Browser') traitSet.add('browser');
  if (arch === 'Mobile' || appStore || playStore) traitSet.add('mobile');
  if (model === 'Local LLM') traitSet.add('local-first');
  if (category === 'mcp-tooling') traitSet.add('mcp');
  if (category === 'local-voice') traitSet.add('voice');

  if (!hasManualTraits) {
    const hay = `${baseName} ${tagline} ${stack} ${(repo?.topics || []).join(' ')} ${repo?.language || ''} ${(appInfo?.genres || []).join(' ')}`;
    for (const [trait, rx] of Object.entries(TRAIT_KEYWORDS)) {
      if (rx.test(hay)) traitSet.add(trait);
    }
  }

  if (traitSet.size === 0) {
    traitSet.add(arch === 'Web' ? 'browser' : 'local-first');
  }
  const traits = [...traitSet].slice(0, 8);

  // Deterministic radar coordinates based on model/traits + hash jitter
  const baseX = model === 'Local LLM' ? 0.24 : model === 'Cloud API' ? 0.76 : 0.48;
  const baseY = traits.includes('multi-agent') ? 0.68 : 0.36;
  const x = clamp(baseX + (hashFloat(slug, 11) - 0.5) * 0.2, 0.1, 0.9);
  const y = clamp(baseY + (hashFloat(slug, 29) - 0.5) * 0.24, 0.1, 0.9);

  const entry = {
    slug,
    category,
    name: displayName,
    ...(repo ? { repo: repo.html_url } : {}),
    ...(appStore ? { appStore: appStore.url } : {}),
    ...(playStore ? { playStore: playStore.url } : {}),
    ...(price ? { price } : {}),
    tagline,
    arch,
    model,
    license,
    stage,
    ...(stage === 'Lesson' && fields['lesson note (only if stage = lesson)']
      ? { lesson: fields['lesson note (only if stage = lesson)'].replace(/\s+/g, ' ').trim().slice(0, 280) }
      : {}),
    stack,
    region: 'Global',
    stars: Number(repo?.stargazers_count || 0),
    traits,
    x,
    y
  };

  if (newCategoryEntry) {
    const existingYaml = fs.readFileSync(CATEGORIES_PATH, 'utf8').trimEnd();
    const appendedBlock = yaml.dump([newCategoryEntry], { lineWidth: 120, noRefs: true }).trimEnd();
    fs.writeFileSync(CATEGORIES_PATH, `${existingYaml}\n\n${appendedBlock}\n`, 'utf8');
    syncCategories();
    console.log(`Proposed new category "${newCategoryEntry.slug}" (${newCategoryEntry.name}) in categories.yaml`);
  }

  const outDir = path.join(variantsRoot, category);
  fs.mkdirSync(outDir, { recursive: true });
  const relPath = `variants/${category}/${slug}.yaml`;
  fs.writeFileSync(path.join(process.cwd(), relPath), yaml.dump(entry, { lineWidth: 120, noRefs: true }));

  console.log(`Generated ${relPath} (${entry.name}, ★ ${entry.stars}, license: ${entry.license})`);

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `slug=${slug}`,
        `file_path=${relPath}`,
        `project_name=${entry.name}`,
        `stars=${entry.stars}`,
        `category=${category}`,
        `repo_url=${entry.repo || entry.appStore || entry.playStore}`,
        `license=${entry.license}`,
        `license_detected=${licenseDetected ? 'true' : 'false'}`,
        `new_category_created=${newCategoryEntry ? 'true' : 'false'}`,
        `new_category_name=${newCategoryEntry ? newCategoryEntry.name : ''}`
      ].join('\n') + '\n'
    );
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
