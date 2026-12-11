import type { Variant } from './types';

export type ListingKind = 'repo' | 'appStore' | 'playStore';

export interface ParsedListingUrl {
  kind: ListingKind;
  /** Stable identity used for duplicate checks: owner/repo, numeric App Store id, or Play package name. */
  id: string;
  /** Canonical URL written to the catalog. */
  url: string;
  /** Two-letter App Store country from the pasted URL, used for the lookup. */
  country?: string;
}

export function parseListingUrl(raw: string): ParsedListingUrl | null {
  const s = raw.trim();
  if (!s) return null;

  const gh = s.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  if (gh) {
    const owner = gh[1];
    const repo = gh[2].replace(/\.git$/i, '');
    return { kind: 'repo', id: `${owner}/${repo}`.toLowerCase(), url: `https://github.com/${owner}/${repo}` };
  }

  const apple = s.match(/^https?:\/\/apps\.apple\.com\/(?:([a-z]{2})\/)?[^\s]*?id(\d{5,})/i);
  if (apple) {
    return {
      kind: 'appStore',
      id: apple[2],
      url: `https://apps.apple.com/app/id${apple[2]}`,
      country: apple[1]?.toLowerCase()
    };
  }

  const play = s.match(/^https?:\/\/play\.google\.com\/store\/apps\/details\?(?:[^\s#]*&)?id=([A-Za-z0-9_.]+)/i);
  if (play) {
    return { kind: 'playStore', id: play[1], url: `https://play.google.com/store/apps/details?id=${play[1]}` };
  }

  return null;
}

/** The catalog entry that already uses this exact repo or store listing, if any. */
export function findExactListing(variants: Variant[], parsed: ParsedListingUrl | null): Variant | undefined {
  if (!parsed) return undefined;
  return variants.find((v) => {
    const existing = v[parsed.kind];
    if (!existing) return false;
    return parseListingUrl(existing)?.id === parsed.id;
  });
}

export interface ListingDetails {
  name?: string;
  tagline?: string;
  stack?: string;
  license?: Variant['license'];
  price?: NonNullable<Variant['price']>;
  stars?: number;
  keywords?: string;
}

function mapLicense(spdx: string | undefined): Variant['license'] {
  const s = (spdx || '').toUpperCase();
  if (s.startsWith('MIT')) return 'MIT';
  if (s.startsWith('APACHE')) return 'Apache-2';
  if (s.startsWith('AGPL')) return 'AGPL';
  if (s.startsWith('GPL')) return 'GPL-3';
  if (s.startsWith('BSD')) return 'BSD-3';
  if (s.startsWith('ISC')) return 'ISC';
  return 'Source';
}

function titleCase(slug: string): string {
  return /[-_]/.test(slug)
    ? slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(' ')
    : slug;
}

/**
 * Fetch what we can about a listing straight from the browser. GitHub's REST API and
 * Apple's lookup API both allow cross-origin requests; Google Play has no public API.
 */
export async function fetchListingDetails(parsed: ParsedListingUrl, signal?: AbortSignal): Promise<ListingDetails | null> {
  if (parsed.kind === 'repo') {
    const res = await fetch(`https://api.github.com/repos/${parsed.id}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal
    });
    if (!res.ok) return null;
    const r = await res.json();
    if (r.private) return null;
    return {
      name: titleCase(String(r.name || '')),
      tagline: String(r.description || '').trim(),
      stack: r.language || undefined,
      license: mapLicense(r.license?.spdx_id),
      stars: Number(r.stargazers_count || 0),
      keywords: [...(r.topics || []), r.language || ''].join(' ')
    };
  }

  if (parsed.kind === 'appStore') {
    const country = parsed.country ? `&country=${parsed.country}` : '';
    const res = await fetch(`https://itunes.apple.com/lookup?id=${parsed.id}${country}`, { signal });
    if (!res.ok) return null;
    const app = (await res.json())?.results?.[0];
    if (!app) return null;
    const firstLine = String(app.description || '')
      .split(/\r?\n/)
      .map((l: string) => l.trim())
      .find((l: string) => l.length >= 12);
    const isPaid = Number(app.price) > 0;
    return {
      // Store names often carry a subtitle ("Reins: for Ollama & LM Studio"); keep the part before it.
      name: String(app.trackName || '').split(/\s[-–—:|]\s|:\s/)[0].trim(),
      tagline: (firstLine || '').slice(0, 180),
      stack: 'iOS',
      license: 'Proprietary',
      price: isPaid ? 'Paid' : 'Free',
      keywords: [...(app.genres || []), app.primaryGenreName || ''].join(' ')
    };
  }

  return null;
}
