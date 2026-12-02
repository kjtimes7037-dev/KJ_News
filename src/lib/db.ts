import { createServiceClient } from "@/lib/db/server";
import type { Article, Category } from "./types";

export function parseArticleId(id: string): number | null {
  if (!/^\d+$/.test(id)) return null;

  const parsed = Number(id);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;

  return parsed;
}

function escapeLikeQuery(query: string): string {
  return query.replace(/[%_\\]/g, (char) => `\\${char}`);
}

export function normalizeSearchQuery(query: string): string {
  return query
    .trim()
    .replace(/[,{}()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function escapePostgrestArrayValue(value: string): string {
  return value.replace(/["\\]/g, (char) => `\\${char}`);
}

interface DbArticle {
  id: number;
  title: string;
  subtitle: string;
  excerpt: string;
  content: string;
  category_id: number;
  author_id: number;
  published_at: string;
  thumbnail_url: string;
  view_count: number;
  tags: string[];
  status: string;
  source: string;
  source_url: string;
  created_at: string;
  updated_at: string;
  categories: { id: number; name: string; slug: string; description: string; color: string } | null;
  authors: { id: number; name: string; role: string } | null;
}

function mapArticle(row: DbArticle): Article {
  return {
    id: String(row.id),
    title: row.title,
    subtitle: row.subtitle || "",
    excerpt: row.excerpt || "",
    content: row.content || "",
    category: row.categories
      ? {
          id: String(row.categories.id),
          name: row.categories.name,
          slug: row.categories.slug,
          description: row.categories.description || "",
          color: row.categories.color || "#64748b",
        }
      : { id: "0", name: "미분류", slug: "uncategorized", description: "", color: "#64748b" },
    author: row.authors
      ? {
          id: String(row.authors.id),
          name: row.authors.name,
          role: row.authors.role,
        }
      : { id: "0", name: "알 수 없음", role: "" },
    publishedAt: row.published_at || "",
    thumbnailUrl: row.thumbnail_url || "",
    viewCount: row.view_count || 0,
    tags: row.tags || [],
    status: row.status as Article["status"],
    source: row.source || undefined,
    sourceUrl: row.source_url || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

const ARTICLE_SELECT = "*, categories(*), authors(*)";
// 목록용: 본문(content)은 크기가 커서 제외한다. 기사 상세만 ARTICLE_SELECT를 쓴다.
const LIST_COLUMNS =
  "id, title, subtitle, excerpt, category_id, author_id, published_at, thumbnail_url, view_count, tags, status, source, source_url, created_at, updated_at";
const LIST_SELECT = `${LIST_COLUMNS}, categories(*), authors(*)`;

export async function getPublishedArticles(limit = 20): Promise<Article[]> {
  const dbClient = await createServiceClient();
  const { data, error } = await dbClient
    .from("articles")
    .select(LIST_SELECT)
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .limit(limit);

  if (error || !data) return [];
  return (data as unknown as DbArticle[]).map(mapArticle);
}

export async function getArticleById(id: string): Promise<Article | null> {
  const articleId = parseArticleId(id);
  if (!articleId) return null;

  const dbClient = await createServiceClient();
  const { data, error } = await dbClient
    .from("articles")
    .select(ARTICLE_SELECT)
    .eq("id", articleId)
    .eq("status", "published")
    .single();

  if (error || !data) return null;
  return mapArticle(data as unknown as DbArticle);
}

export async function getArticlesByCategory(slug: string): Promise<Article[]> {
  const dbClient = await createServiceClient();

  const { data: cat } = await dbClient
    .from("categories")
    .select("id")
    .eq("slug", slug)
    .single();

  if (!cat) return [];

  const { data, error } = await dbClient
    .from("articles")
    .select(LIST_SELECT)
    .eq("category_id", cat.id)
    .eq("status", "published")
    .order("published_at", { ascending: false });

  if (error || !data) return [];
  return (data as unknown as DbArticle[]).map(mapArticle);
}

export async function getArticlesByCategorySlugs(
  slugs: string[],
  limit: number = 4
): Promise<Record<string, Article[]>> {
  const normalizedSlugs = [...new Set(slugs.filter(Boolean))];
  const grouped: Record<string, Article[]> = {};

  for (const slug of normalizedSlugs) {
    grouped[slug] = [];
  }

  if (normalizedSlugs.length === 0) {
    return grouped;
  }

  const dbClient = await createServiceClient();

  const { data: categories, error: categoryError } = await dbClient
    .from("categories")
    .select("id, slug")
    .in("slug", normalizedSlugs);

  if (categoryError || !categories || categories.length === 0) {
    return grouped;
  }

  const categoryIds = categories.map((category) => category.id);

  const { data, error } = await dbClient
    .from("articles")
    .select(LIST_SELECT)
    .eq("status", "published")
    .in("category_id", categoryIds)
    .order("published_at", { ascending: false });

  if (error || !data) {
    return grouped;
  }

  for (const row of data as unknown as DbArticle[]) {
    const article = mapArticle(row);
    const slug = article.category.slug;
    const bucket = grouped[slug];

    if (!bucket || bucket.length >= limit) {
      continue;
    }

    bucket.push(article);
  }

  return grouped;
}

export async function getMostViewedArticles(limit = 5): Promise<Article[]> {
  const dbClient = await createServiceClient();
  const { data, error } = await dbClient
    .from("articles")
    .select(LIST_SELECT)
    .eq("status", "published")
    .order("view_count", { ascending: false })
    .limit(limit);

  if (error || !data) return [];
  return (data as unknown as DbArticle[]).map(mapArticle);
}


export async function getRelatedArticles(article: Article, limit = 4): Promise<Article[]> {
  const articleId = parseArticleId(article.id);
  if (!articleId) return [];

  const dbClient = await createServiceClient();
  const { data: cat } = await dbClient
    .from("categories")
    .select("id")
    .eq("slug", article.category.slug)
    .single();

  if (!cat) return [];

  const { data, error } = await dbClient
    .from("articles")
    .select(LIST_SELECT)
    .eq("status", "published")
    .eq("category_id", cat.id)
    .neq("id", articleId)
    .order("published_at", { ascending: false })
    .limit(limit);

  if (error || !data) return [];
  return (data as unknown as DbArticle[]).map(mapArticle);
}


export async function getCategories(): Promise<Category[]> {
  const dbClient = await createServiceClient();
  const { data, error } = await dbClient
    .from("categories")
    .select("*")
    .order("id");

  if (error || !data) return [];
  return data.map((c) => ({
    id: String(c.id),
    name: c.name,
    slug: c.slug,
    description: c.description || "",
    color: c.color || "#64748b",
  }));
}


export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  const dbClient = await createServiceClient();
  const { data, error } = await dbClient
    .from("categories")
    .select("*")
    .eq("slug", slug)
    .single();

  if (error || !data) return null;
  return {
    id: String(data.id),
    name: data.name,
    slug: data.slug,
    description: data.description || "",
    color: data.color || "#64748b",
  };
}


export async function getPublishedArticleIds(): Promise<string[]> {
  const dbClient = await createServiceClient();
  const { data } = await dbClient
    .from("articles")
    .select("id")
    .eq("status", "published");

  return (data || []).map((a) => String(a.id));
}

export async function getCategorySlugs(): Promise<string[]> {
  const dbClient = await createServiceClient();
  const { data } = await dbClient.from("categories").select("slug");
  return (data || []).map((c) => c.slug);
}

export async function getPublishedArticlesPaginated(
  page: number,
  perPage: number
): Promise<{ articles: Article[]; total: number }> {
  const dbClient = await createServiceClient();
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  const { data, error, count } = await dbClient
    .from("articles")
    .select(LIST_SELECT, { count: "exact" })
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .range(from, to);

  if (error || !data) return { articles: [], total: 0 };
  return {
    articles: (data as unknown as DbArticle[]).map(mapArticle),
    total: count || 0,
  };
}

export async function getArticlesByCategoryPaginated(
  slug: string,
  page: number,
  perPage: number
): Promise<{ articles: Article[]; total: number }> {
  const dbClient = await createServiceClient();

  const { data: cat } = await dbClient
    .from("categories")
    .select("id")
    .eq("slug", slug)
    .single();

  if (!cat) return { articles: [], total: 0 };

  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  const { data, error, count } = await dbClient
    .from("articles")
    .select(LIST_SELECT, { count: "exact" })
    .eq("category_id", cat.id)
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .range(from, to);

  if (error || !data) return { articles: [], total: 0 };
  return {
    articles: (data as unknown as DbArticle[]).map(mapArticle),
    total: count || 0,
  };
}

export async function searchArticlesPaginated(
  query: string,
  page: number,
  perPage: number
): Promise<{ articles: Article[]; total: number }> {
  const normalizedQuery = normalizeSearchQuery(query);
  if (!normalizedQuery) return { articles: [], total: 0 };

  const dbClient = await createServiceClient();
  const escaped = escapeLikeQuery(normalizedQuery);
  const escapedTag = escapePostgrestArrayValue(normalizedQuery);
  const q = `%${escaped}%`;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  const { data, error, count } = await dbClient
    .from("articles")
    .select(LIST_SELECT, { count: "exact" })
    .eq("status", "published")
    .or(`title.ilike.${q},excerpt.ilike.${q},tags.cs.{"${escapedTag}"}`)
    .order("published_at", { ascending: false })
    .range(from, to);

  if (error || !data) return { articles: [], total: 0 };
  return {
    articles: (data as unknown as DbArticle[]).map(mapArticle),
    total: count || 0,
  };
}
