export interface Category {
  slug: string;
  name: string;
  description: string;
}

export interface Variant {
  slug: string;
  category: string;
  name: string;
  /** GitHub repo. Optional when the entry has an App Store or Google Play link instead. */
  repo?: string;
  appStore?: string;
  playStore?: string;
  price?: 'Free' | 'Freemium' | 'Paid' | 'Subscription';
  demo?: string;
  tagline: string;
  arch: 'Desktop' | 'CLI' | 'Web' | 'Browser' | 'SDK' | 'Mobile';
  model: 'Standalone' | 'Local LLM' | 'Hybrid' | 'Cloud API';
  license: 'MIT' | 'Apache-2' | 'AGPL' | 'GPL-3' | 'BSD-3' | 'ISC' | 'Source' | 'Proprietary';
  stage: 'Prod' | 'Beta' | 'Proto' | 'Lesson';
  lesson?: string;
  stack: string;
  region: string;
  stars: number;
  spark?: number[];
  traits: string[];
  x: number;
  y: number;
  addedAt?: string;
}

export interface CatalogIndex {
  generatedAt: string;
  categories: Category[];
  variants: Variant[];
}

export interface PulseSummary {
  total: number;
  byCategory: Record<string, number>;
  byVariant: Record<string, number>;
  myCategories?: string[];
}
