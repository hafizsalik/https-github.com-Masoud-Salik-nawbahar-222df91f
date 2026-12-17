import { supabase } from "@/integrations/supabase/client";

export type AdminArticleStatus = "pending" | "published" | "rejected";

export interface AdminArticle {
  id: string;
  title: string;
  content: string;
  author_id: string;
  status: string;
  created_at: string;
  view_count: number | null;
  total_feed_rank: number | null;
  editorial_score_science: number | null;
  editorial_score_ethics: number | null;
  editorial_score_writing: number | null;
  editorial_score_timing: number | null;
  editorial_score_innovation: number | null;
  profiles?: { display_name: string } | null;
}

export interface DashboardStats {
  totalArticles: number;
  totalUsers: number;
  totalViews: number;
  totalComments: number;
  totalReactions: number;
  totalBookmarks: number;
  pendingArticles: number;
  reportedComments: number;
  reportedArticles: number;
  openContentReports: number;
}

export interface LegacyReport {
  id: string;
  kind: "comment" | "article";
  contentId: string;
  articleId: string | null;
  articleTitle: string | null;
  content: string;
  reason: string | null;
  reporterName: string | null;
  createdAt: string;
}

export async function fetchAdminDashboardStats(): Promise<DashboardStats> {
  const { data, error } = await supabase.rpc("get_admin_dashboard_stats" as any);
  if (error) throw error;

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, number | string> | undefined;
  if (!row) throw new Error("آمار مدیریت دریافت نشد");

  const numberValue = (key: string) => Number(row[key] ?? 0);
  return {
    totalArticles: numberValue("total_articles"),
    totalUsers: numberValue("total_users"),
    totalViews: numberValue("total_views"),
    totalComments: numberValue("total_comments"),
    totalReactions: numberValue("total_reactions"),
    totalBookmarks: numberValue("total_bookmarks"),
    pendingArticles: numberValue("pending_articles"),
    reportedComments: numberValue("reported_comments"),
    reportedArticles: numberValue("reported_articles"),
    openContentReports: numberValue("open_content_reports"),
  };
}

export async function fetchAdminArticles(status: AdminArticleStatus): Promise<AdminArticle[]> {
  const { data: articles, error } = await supabase
    .from("articles")
    .select("id, title, content, author_id, status, created_at, view_count, total_feed_rank, editorial_score_science, editorial_score_ethics, editorial_score_writing, editorial_score_timing, editorial_score_innovation")
    .eq("status", status)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) throw error;
  if (!articles?.length) return [];

  const authorIds = [...new Set(articles.map((article) => article.author_id).filter(Boolean))];
  const { data: profiles, error: profilesError } = authorIds.length
    ? await supabase.from("profiles").select("id, display_name").in("id", authorIds)
    : { data: [], error: null };

  if (profilesError) throw profilesError;
  const profilesById = new Map((profiles || []).map((profile) => [profile.id, profile]));

  return articles.map((article) => ({
    ...article,
    profiles: profilesById.get(article.author_id) || null,
  }));
}

export async function fetchLegacyReports(): Promise<LegacyReport[]> {
  const [commentReportsResult, articleReportsResult] = await Promise.all([
    supabase
      .from("reported_comments")
      .select("id, comment_id, reporter_id, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("reported_articles")
      .select("id, article_id, reporter_id, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  if (commentReportsResult.error) throw commentReportsResult.error;
  if (articleReportsResult.error) throw articleReportsResult.error;

  const commentReports = commentReportsResult.data || [];
  const articleReports = articleReportsResult.data || [];
  const commentIds = [...new Set(commentReports.map((report) => report.comment_id))];

  const { data: comments, error: commentsError } = commentIds.length
    ? await supabase.from("comments").select("id, content, article_id").in("id", commentIds)
    : { data: [], error: null };
  if (commentsError) throw commentsError;

  const commentsById = new Map((comments || []).map((comment) => [comment.id, comment]));
  const articleIds = [...new Set([
    ...articleReports.map((report) => report.article_id),
    ...(comments || []).map((comment) => comment.article_id),
  ].filter(Boolean))];
  const reporterIds = [...new Set([
    ...commentReports.map((report) => report.reporter_id),
    ...articleReports.map((report) => report.reporter_id),
  ].filter(Boolean))];

  const [articlesResult, reportersResult] = await Promise.all([
    articleIds.length
      ? supabase.from("articles").select("id, title").in("id", articleIds)
      : Promise.resolve({ data: [], error: null }),
    reporterIds.length
      ? supabase.from("profiles").select("id, display_name").in("id", reporterIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (articlesResult.error) throw articlesResult.error;
  if (reportersResult.error) throw reportersResult.error;

  const articlesById = new Map((articlesResult.data || []).map((article) => [article.id, article]));
  const reportersById = new Map((reportersResult.data || []).map((profile) => [profile.id, profile]));

  const reports: LegacyReport[] = [
    ...commentReports.map((report): LegacyReport => {
      const comment = commentsById.get(report.comment_id);
      const article = comment?.article_id ? articlesById.get(comment.article_id) : null;
      return {
        id: report.id,
        kind: "comment",
        contentId: report.comment_id,
        articleId: comment?.article_id || null,
        articleTitle: article?.title || null,
        content: comment?.content || "این نظر دیگر در دسترس نیست",
        reason: report.reason,
        reporterName: reportersById.get(report.reporter_id)?.display_name || null,
        createdAt: report.created_at,
      };
    }),
    ...articleReports.map((report): LegacyReport => ({
      id: report.id,
      kind: "article",
      contentId: report.article_id,
      articleId: report.article_id,
      articleTitle: articlesById.get(report.article_id)?.title || null,
      content: articlesById.get(report.article_id)?.title || "این مقاله دیگر در دسترس نیست",
      reason: report.reason,
      reporterName: reportersById.get(report.reporter_id)?.display_name || null,
      createdAt: report.created_at,
    })),
  ];

  return reports.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
