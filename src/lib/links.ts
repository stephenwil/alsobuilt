import type { Variant } from './types';

export interface SourceLink {
  kind: 'github' | 'appStore' | 'playStore';
  href: string;
  label: string;
  title: string;
}

type Linkable = Pick<Variant, 'repo' | 'appStore' | 'playStore'>;

/** Every place an entry can be opened, GitHub first, then the stores. */
export function sourceLinks(v: Linkable): SourceLink[] {
  const links: SourceLink[] = [];
  if (v.repo) links.push({ kind: 'github', href: v.repo, label: 'GitHub', title: 'Open GitHub repository' });
  if (v.appStore) links.push({ kind: 'appStore', href: v.appStore, label: 'App Store', title: 'Open on the Apple App Store' });
  if (v.playStore) links.push({ kind: 'playStore', href: v.playStore, label: 'Google Play', title: 'Open on Google Play' });
  return links;
}

/** The link used when the entry's name or row is clicked. */
export function primaryLink(v: Linkable): SourceLink | undefined {
  return sourceLinks(v)[0];
}

export function primaryUrl(v: Linkable): string {
  return primaryLink(v)?.href ?? '#';
}

export function primaryLinkTitle(v: Linkable): string {
  return primaryLink(v)?.title ?? '';
}

/** Store platforms an entry ships on, e.g. "iOS · Android". */
export function platformLabel(v: Linkable): string {
  return [v.appStore && 'iOS', v.playStore && 'Android'].filter(Boolean).join(' · ');
}

/** Stars for GitHub projects; the store platforms for apps without a repo. */
export function popularityLabel(v: Linkable & Pick<Variant, 'stars'>): string {
  if (!v.repo) return platformLabel(v) || '—';
  return `★ ${v.stars >= 1000 ? `${(v.stars / 1000).toFixed(1)}k` : v.stars}`;
}
