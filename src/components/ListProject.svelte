<script lang="ts">
  import type { CatalogIndex, Variant } from '../lib/types';
  import { ALL_TRAITS, buildVariantYaml, detectTraits, rankVariants } from '../lib/similarity';
  import {
    fetchListingDetails,
    findExactListing,
    parseListingUrl,
    type ListingKind,
    type ParsedListingUrl
  } from '../lib/listing';
  import { platformLabel, primaryUrl } from '../lib/links';
  import { SITE_URL } from '../lib/site';
  import { trackEvent } from '../lib/analytics';

  interface Props {
    catalog: CatalogIndex;
  }

  let { catalog }: Props = $props();

  const ARCH_OPTIONS = ['Mobile', 'Desktop', 'Web', 'CLI', 'SDK', 'Browser'];
  const MODEL_OPTIONS = ['Standalone', 'Local LLM', 'Hybrid', 'Cloud API'];
  const LICENSE_OPTIONS = ['MIT', 'Apache-2', 'AGPL', 'GPL-3', 'BSD-3', 'ISC', 'Source', 'Proprietary'];
  const STAGE_OPTIONS = ['Prod', 'Beta', 'Proto'];
  const PRICE_OPTIONS = ['Free', 'Freemium', 'Paid', 'Subscription'];
  const ISSUE_FORM = 'https://github.com/stephenwil/alsobuilt/issues/new';

  const LINK_FIELDS: Array<{ kind: ListingKind; label: string; placeholder: string }> = [
    { kind: 'repo', label: 'GitHub repo', placeholder: 'https://github.com/owner/repo' },
    { kind: 'appStore', label: 'App Store', placeholder: 'https://apps.apple.com/…/id123456789' },
    { kind: 'playStore', label: 'Google Play', placeholder: 'https://play.google.com/store/apps/details?id=…' }
  ];

  let links = $state<Record<ListingKind, string>>({ repo: '', appStore: '', playStore: '' });
  let name = $state('');
  let tagline = $state('');
  let category = $state('');
  let arch = $state('Desktop');
  let model = $state('Standalone');
  let license = $state('MIT');
  let stage = $state('Beta');
  let stack = $state('');
  let price = $state('Free');
  let fetchedKeywords = $state('');
  let manualAdd = $state<string[]>([]);
  let manualRemove = $state<string[]>([]);
  let showTagPicker = $state(false);
  let lookupStatus = $state<'idle' | 'loading' | 'done' | 'failed'>('idle');
  let copied = $state('');
  // Fields the developer has edited by hand; auto-fill never overwrites these.
  let touched = $state<Record<string, boolean>>({});

  let parsed = $derived({
    repo: parseListingUrl(links.repo),
    appStore: parseListingUrl(links.appStore),
    playStore: parseListingUrl(links.playStore)
  });

  function linkError(kind: ListingKind): string {
    const raw = links[kind].trim();
    if (!raw) return '';
    const p = parsed[kind];
    if (!p) return 'Not a recognised link';
    if (p.kind !== kind) return `That looks like a ${LINK_FIELDS.find((f) => f.kind === p.kind)?.label} link`;
    return '';
  }

  // A link only counts when it's in its own box (an App Store URL in the GitHub box doesn't).
  let validLinks = $derived(
    LINK_FIELDS.map((f) => parsed[f.kind]).filter(
      (p, i): p is ParsedListingUrl => p !== null && p.kind === LINK_FIELDS[i].kind
    )
  );
  let hasStoreLink = $derived(validLinks.some((p) => p.kind !== 'repo'));

  let duplicate = $derived.by((): Variant | undefined => {
    for (const p of validLinks) {
      const hit = findExactListing(catalog.variants, p);
      if (hit) return hit;
    }
    return undefined;
  });

  let autoTraits = $derived.by(() => {
    const found = new Set(detectTraits(`${name} ${tagline} ${stack} ${fetchedKeywords}`));
    if (hasStoreLink || arch === 'Mobile') found.add('mobile');
    if (arch === 'CLI') found.add('cli');
    if (arch === 'Browser') found.add('browser');
    if (model === 'Local LLM') found.add('local-first');
    return [...found];
  });

  let traits = $derived.by(() => {
    const out = new Set<string>();
    for (const t of autoTraits) if (!manualRemove.includes(t)) out.add(t);
    for (const t of manualAdd) out.add(t);
    return out;
  });

  let pitch = $derived(`${name} ${tagline}`.trim());

  let matches = $derived(
    pitch.length >= 3 || traits.size > 0
      ? rankVariants(catalog.variants, pitch, traits, 'discovery', catalog.generatedAt)
          .filter((r) => r.overlap >= 15 && r.variant.slug !== duplicate?.slug)
          .slice(0, 5)
      : []
  );

  // Until the developer picks a category, suggest the one their closest matches sit in.
  let suggestedCategory = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const r of matches.slice(0, 3)) counts.set(r.variant.category, (counts.get(r.variant.category) ?? 0) + r.overlap);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best) return best;
    return hasStoreLink ? 'mobile-apps' : catalog.categories[0]?.slug ?? '';
  });
  let effectiveCategory = $derived(touched.category && category ? category : suggestedCategory);

  let missing = $derived.by(() => {
    const out: string[] = [];
    if (validLinks.length === 0) out.push('a GitHub, App Store or Google Play link');
    if (name.trim().length < 2) out.push('a name');
    if (tagline.trim().length < 12) out.push('a one-line description (12+ characters)');
    return out;
  });
  let canSubmit = $derived(!duplicate && missing.length === 0);

  let generated = $derived(
    buildVariantYaml({
      name: name.trim() || 'My Project',
      category: effectiveCategory,
      repo: parsed.repo?.kind === 'repo' ? parsed.repo.url : undefined,
      appStore: parsed.appStore?.kind === 'appStore' ? parsed.appStore.url : undefined,
      playStore: parsed.playStore?.kind === 'playStore' ? parsed.playStore.url : undefined,
      price: hasStoreLink ? price : undefined,
      tagline: tagline.trim(),
      arch,
      model,
      license,
      stage,
      stack: stack.trim() || 'TypeScript',
      traits: [...traits]
    })
  );

  let issueUrl = $derived.by(() => {
    const q = new URLSearchParams({ template: 'submit-project.yml', title: `[Submit]: ${name.trim()}` });
    if (parsed.repo?.kind === 'repo') q.set('repo', parsed.repo.url);
    if (parsed.appStore?.kind === 'appStore') q.set('app_store', parsed.appStore.url);
    if (parsed.playStore?.kind === 'playStore') q.set('play_store', parsed.playStore.url);
    if (hasStoreLink) q.set('price', price);
    q.set('display_name', name.trim());
    q.set('category', effectiveCategory);
    q.set('arch', arch);
    q.set('model', model);
    q.set('stage', stage);
    q.set('tagline', tagline.trim());
    if (stack.trim()) q.set('stack', stack.trim());
    if (traits.size) q.set('traits', [...traits].join(', '));
    return `${ISSUE_FORM}?${q.toString()}`;
  });

  let badgeMarkdown = $derived(
    duplicate
      ? `[![Listed on AlsoBuilt](https://img.shields.io/badge/AlsoBuilt-listed-6366f1?style=flat-square)](${SITE_URL}/?cat=${duplicate.category})`
      : ''
  );

  // Auto-fill from the first valid link: GitHub first (stars, license), then the App Store.
  let lookupKey = $derived(
    validLinks
      .filter((p) => p.kind !== 'playStore')
      .map((p) => `${p.kind}:${p.id}`)
      .join('|')
  );

  $effect(() => {
    const key = lookupKey;
    const targets = validLinks.filter((p) => p.kind !== 'playStore');
    if (!key || duplicate) {
      lookupStatus = 'idle';
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      lookupStatus = 'loading';
      fetchedKeywords = '';
      try {
        let filledAny = false;
        for (const target of targets) {
          const d = await fetchListingDetails(target, ctrl.signal);
          if (!d) continue;
          filledAny = true;
          if (!touched.name && !name.trim() && d.name) name = d.name.slice(0, 64);
          if (!touched.tagline && !tagline.trim() && d.tagline) tagline = d.tagline.slice(0, 180);
          if (!touched.stack && !stack.trim() && d.stack) stack = d.stack.slice(0, 80);
          if (!touched.license && d.license && target.kind === 'repo') license = d.license;
          if (!touched.license && d.license && target.kind !== 'repo' && !parsed.repo) license = d.license;
          if (!touched.price && d.price) price = d.price;
          if (d.keywords) fetchedKeywords = `${fetchedKeywords} ${d.keywords}`.trim();
        }
        lookupStatus = filledAny ? 'done' : 'failed';
      } catch {
        if (!ctrl.signal.aborted) lookupStatus = 'failed';
      }
    }, 450);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  });

  // Store-only apps default to Mobile + Proprietary unless the developer chose otherwise.
  $effect(() => {
    if (hasStoreLink && !touched.arch) arch = 'Mobile';
    if (hasStoreLink && !parsed.repo && !touched.license) license = 'Proprietary';
  });

  function touch(field: string) {
    touched = { ...touched, [field]: true };
  }

  function toggleTrait(t: string) {
    if (traits.has(t)) {
      manualAdd = manualAdd.filter((x) => x !== t);
      if (autoTraits.includes(t) && !manualRemove.includes(t)) manualRemove = [...manualRemove, t];
    } else {
      manualRemove = manualRemove.filter((x) => x !== t);
      if (!autoTraits.includes(t)) manualAdd = [...manualAdd, t];
    }
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = label;
      setTimeout(() => {
        if (copied === label) copied = '';
      }, 1800);
    } catch {
      // Clipboard can be blocked; the text stays visible to copy by hand.
    }
  }

  function categoryName(slug: string): string {
    return catalog.categories.find((c) => c.slug === slug)?.name ?? slug;
  }

  const inputCls =
    'h-9 px-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-sm text-[var(--fg)] focus:outline-none focus:border-[var(--primary)] w-full min-w-0';
  const labelCls = 'text-[11px] font-medium uppercase tracking-wider text-[var(--muted)]';
</script>

<div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] gap-5">
  <!-- Form -->
  <div class="flex flex-col gap-4 min-w-0">
    <div class="flex flex-col gap-2">
      <span class={labelCls}>1 · Where can people find it? <span class="normal-case tracking-normal">(at least one)</span></span>
      {#each LINK_FIELDS as f (f.kind)}
        {@const err = linkError(f.kind)}
        <label class="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2">
          <span class="text-xs text-[var(--fg)]">{f.label}</span>
          <input
            type="url"
            bind:value={links[f.kind]}
            placeholder={f.placeholder}
            class="{inputCls} {err ? 'border-[var(--amber)]' : ''}"
          />
        </label>
        {#if err}
          <span class="text-[11px] text-[var(--amber)] pl-[7rem]">{err}</span>
        {/if}
      {/each}
      {#if lookupStatus === 'loading'}
        <span class="text-[11px] text-[var(--muted)] pl-[7rem]">Fetching details…</span>
      {:else if lookupStatus === 'done'}
        <span class="text-[11px] text-[var(--emerald)] pl-[7rem]">Filled in what we could find. Check and edit below.</span>
      {:else if lookupStatus === 'failed'}
        <span class="text-[11px] text-[var(--muted)] pl-[7rem]">Couldn't fetch details. Fill them in below.</span>
      {/if}
      {#if parsed.playStore?.kind === 'playStore' && validLinks.length === 1}
        <span class="text-[11px] text-[var(--muted)] pl-[7rem]">Google Play has no public API, so add the details yourself.</span>
      {/if}
    </div>

    {#if duplicate}
      <div class="rounded-xl border border-[var(--amber)]/60 bg-[var(--amber)]/10 p-4 flex flex-col gap-2.5">
        <div class="text-sm font-semibold text-[var(--fg)]">
          Already listed as
          <a href={primaryUrl(duplicate)} target="_blank" rel="noopener noreferrer" class="text-[var(--primary)]">{duplicate.name} ↗</a>
          in {categoryName(duplicate.category)}.
        </div>
        <p class="m-0 text-xs text-[var(--muted)]">
          No need to submit it again. To change its details, open a PR editing
          <code class="font-mono">variants/{duplicate.category}/{duplicate.slug}.yaml</code>.
        </p>
        <div class="flex items-center gap-2 flex-wrap">
          <img
            src="https://img.shields.io/badge/AlsoBuilt-listed-6366f1?style=flat-square"
            alt="Listed on AlsoBuilt"
            height="20"
            class="rounded-sm"
          />
          <button
            type="button"
            onclick={() => copy(badgeMarkdown, 'badge')}
            class="px-2.5 py-1 rounded-md bg-[var(--card)] border border-[var(--border)] text-xs font-medium cursor-pointer hover:border-[var(--primary)]"
          >
            {copied === 'badge' ? '✓ Copied' : 'Copy README badge'}
          </button>
        </div>
      </div>
    {:else}
      <div class="flex flex-col gap-2">
        <span class={labelCls}>2 · What is it?</span>
        <input
          bind:value={name}
          oninput={() => touch('name')}
          maxlength="64"
          placeholder="Project or app name"
          class={inputCls}
        />
        <textarea
          bind:value={tagline}
          oninput={() => touch('tagline')}
          maxlength="180"
          rows="2"
          placeholder="One sentence on what it does and who it's for"
          class="{inputCls} h-auto py-2 resize-none"
        ></textarea>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <label class="flex flex-col gap-1">
            <span class="text-[11px] text-[var(--muted)]">Category{#if !touched.category}<span class="italic">&nbsp;· suggested</span>{/if}</span>
            <select
              value={effectiveCategory}
              onchange={(e) => {
                category = (e.target as HTMLSelectElement).value;
                touch('category');
              }}
              class={inputCls}
            >
              {#each catalog.categories as cat (cat.slug)}
                <option value={cat.slug}>{cat.name}</option>
              {/each}
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[11px] text-[var(--muted)]">Form factor</span>
            <select bind:value={arch} onchange={() => touch('arch')} class={inputCls}>
              {#each ARCH_OPTIONS as o}<option value={o}>{o}</option>{/each}
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[11px] text-[var(--muted)]">AI / runtime</span>
            <select bind:value={model} class={inputCls}>
              {#each MODEL_OPTIONS as o}<option value={o}>{o}</option>{/each}
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[11px] text-[var(--muted)]">License</span>
            <select bind:value={license} onchange={() => touch('license')} class={inputCls}>
              {#each LICENSE_OPTIONS as o}<option value={o}>{o}</option>{/each}
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[11px] text-[var(--muted)]">Stage</span>
            <select bind:value={stage} class={inputCls}>
              {#each STAGE_OPTIONS as o}<option value={o}>{o}</option>{/each}
            </select>
          </label>
          {#if hasStoreLink}
            <label class="flex flex-col gap-1">
              <span class="text-[11px] text-[var(--muted)]">Pricing</span>
              <select bind:value={price} onchange={() => touch('price')} class={inputCls}>
                {#each PRICE_OPTIONS as o}<option value={o}>{o}</option>{/each}
              </select>
            </label>
          {/if}
          <label class="flex flex-col gap-1 col-span-2 sm:col-span-3">
            <span class="text-[11px] text-[var(--muted)]">Stack</span>
            <input bind:value={stack} oninput={() => touch('stack')} maxlength="80" placeholder="e.g. Swift + SwiftUI, Rust + Tauri" class={inputCls} />
          </label>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap pt-1">
          <span class="text-xs text-[var(--muted)]">Tags:</span>
          {#if traits.size === 0}
            <span class="text-xs italic text-[var(--muted)]">none yet</span>
          {/if}
          {#each [...traits] as t (t)}
            <button
              type="button"
              onclick={() => toggleTrait(t)}
              title="Click to remove tag"
              class="px-2 py-0.5 rounded-full font-mono text-[11px] bg-[var(--primary)]/15 border border-[var(--primary)]/60 text-[var(--fg)] cursor-pointer hover:bg-[var(--primary)]/25"
            >
              {t} ×
            </button>
          {/each}
          <button
            type="button"
            onclick={() => (showTagPicker = !showTagPicker)}
            class="text-xs text-[var(--muted)] hover:text-[var(--fg)] bg-transparent border-0 cursor-pointer underline underline-offset-2"
          >
            {showTagPicker ? 'Done' : '+ Edit tags'}
          </button>
        </div>
        {#if showTagPicker}
          <div class="flex flex-wrap gap-1.5">
            {#each ALL_TRAITS as t (t)}
              {@const on = traits.has(t)}
              <button
                type="button"
                onclick={() => toggleTrait(t)}
                class="px-2 py-0.5 rounded-full font-mono text-[11px] border cursor-pointer {on
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                  : 'bg-[var(--secondary)] text-[var(--muted)] border-[var(--border)] hover:border-[var(--primary)]'}"
              >
                {on ? '✓ ' : '+ '}{t}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </div>

  <!-- Similarity + submit -->
  {#if !duplicate}
    <div class="flex flex-col gap-3 min-w-0">
      <span class={labelCls}>3 · Who's closest to you</span>
      {#if matches.length === 0}
        <div class="rounded-xl border border-dashed border-[var(--border)] p-4 text-xs text-[var(--muted)]">
          {pitch.length < 3
            ? 'Add a link or describe your project and the closest existing entries appear here.'
            : 'Nothing close yet. Looks like open ground.'}
        </div>
      {:else}
        <ul class="m-0 p-0 list-none flex flex-col gap-2">
          {#each matches as { variant: v, overlap } (v.slug)}
            {@const shared = v.traits.filter((t) => traits.has(t))}
            {@const yours = [...traits].filter((t) => !v.traits.includes(t))}
            <li class="rounded-lg border border-[var(--border)] bg-[var(--bg)]/60 p-2.5 flex flex-col gap-1">
              <div class="flex items-center justify-between gap-2">
                <a
                  href={primaryUrl(v)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onclick={() => trackEvent('repo_click', v.category)}
                  class="font-mono text-xs font-semibold text-[var(--fg)] no-underline hover:text-[var(--primary)] hover:underline truncate"
                >
                  {v.name} ↗
                </a>
                <span
                  class="shrink-0 px-2 py-0.5 rounded-full font-mono text-[11px] font-bold {overlap >= 65
                    ? 'bg-[var(--amber)]/20 text-[var(--amber)]'
                    : overlap >= 35
                      ? 'bg-[var(--blue)]/20 text-[var(--blue)]'
                      : 'bg-[var(--secondary)] text-[var(--muted)]'}"
                >
                  {overlap}%
                </span>
              </div>
              <div class="text-[11px] text-[var(--muted)] line-clamp-2">
                {categoryName(v.category)}{platformLabel(v) ? ` · ${platformLabel(v)}` : ''} · {v.tagline}
              </div>
              {#if shared.length || yours.length}
                <div class="flex flex-wrap gap-1">
                  {#each shared as t (t)}
                    <span class="px-1.5 py-0.5 rounded font-mono text-[10px] bg-[var(--secondary)] text-[var(--muted)]">{t}</span>
                  {/each}
                  {#each yours as t (t)}
                    <span class="px-1.5 py-0.5 rounded font-mono text-[10px] bg-[var(--emerald)]/15 text-[var(--emerald)] font-semibold" title="You have this, they don't">+ {t}</span>
                  {/each}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
        <p class="m-0 text-[11px] text-[var(--muted)]">
          Similar projects are welcome. That's what AlsoBuilt is for. Green tags are what yours adds.
        </p>
      {/if}

      <div class="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40 p-3 flex flex-col gap-2.5">
        <span class={labelCls}>4 · Submit</span>
        {#if !canSubmit}
          <span class="text-xs text-[var(--muted)]">Still needed: {missing.join(', ')}.</span>
        {/if}
        <div class="flex gap-2 flex-wrap">
          <a
            href={canSubmit ? issueUrl : undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!canSubmit}
            onclick={(e) => (canSubmit ? trackEvent('submit_click', effectiveCategory) : e.preventDefault())}
            class="px-3 py-1.5 rounded-lg bg-[var(--emerald)] text-white text-xs font-medium no-underline {canSubmit
              ? 'hover:opacity-90'
              : 'opacity-40 cursor-not-allowed'}"
            title="Opens a pre-filled GitHub issue. A GitHub Action turns it into a catalog PR."
          >
            Submit via GitHub Issue ↗
          </a>
          <a
            href={canSubmit ? generated.prUrl : undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!canSubmit}
            onclick={(e) => (canSubmit ? trackEvent('submit_click', effectiveCategory) : e.preventDefault())}
            class="px-3 py-1.5 rounded-lg bg-[var(--primary)] text-white text-xs font-medium no-underline {canSubmit
              ? 'hover:opacity-90'
              : 'opacity-40 cursor-not-allowed'}"
          >
            Open PR on GitHub ↗
          </a>
          <button
            type="button"
            disabled={!canSubmit}
            onclick={() => copy(generated.yaml, 'yaml')}
            class="px-3 py-1.5 rounded-lg bg-[var(--card)] border border-[var(--border)] text-xs cursor-pointer hover:border-[var(--primary)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {copied === 'yaml' ? '✓ Copied' : 'Copy YAML'}
          </button>
        </div>
        <details class="text-xs">
          <summary class="cursor-pointer text-[var(--muted)]">Preview <code class="font-mono">variants/{effectiveCategory}/{generated.slug}.yaml</code></summary>
          <pre class="m-0 mt-2 p-3 rounded-lg bg-[var(--bg)] border border-[var(--border)] font-mono text-[11px] overflow-x-auto">{generated.yaml}</pre>
        </details>
      </div>
    </div>
  {/if}
</div>
