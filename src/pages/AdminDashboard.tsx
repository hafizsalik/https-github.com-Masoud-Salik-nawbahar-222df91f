import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, ArrowRight, BarChart3, Bookmark, CheckCircle, ChevronLeft,
  Clock, Eye, FileText, Flag, Inbox, MessageCircle, RefreshCw, Search,
  Shield, ShieldCheck, ThumbsUp, Trash2, TrendingUp, Users, X, XCircle,
  type LucideIcon,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/hooks/useUserRole";
import { useOfflineStatus } from "@/hooks/useOfflineStatus";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { formatSolarShort } from "@/lib/solarHijri";
import { cn, toPersianNumber } from "@/lib/utils";
import { ReviewModal } from "@/components/admin/ReviewModal";
import AdminAnalyticsDashboard from "@/components/admin/AdminAnalyticsDashboard";
import ReportManagement from "@/components/admin/ReportManagement";
import {
  fetchAdminArticles, fetchAdminDashboardStats, fetchLegacyReports,
  type AdminArticle, type AdminArticleStatus, type LegacyReport,
} from "@/services/adminDashboard";

const ADMIN_TABS = ["stats", "analytics", "pending", "published", "rejected", "reports", "content-reports"] as const;
type AdminTab = typeof ADMIN_TABS[number];
const ARTICLE_TABS: AdminArticleStatus[] = ["pending", "published", "rejected"];

const reportReasons: Record<string, string> = {
  spam: "تبلیغات یا هرزنامه",
  harassment: "آزار و اذیت",
  misinformation: "اطلاعات نادرست",
  inappropriate: "محتوای نامناسب",
  copyright: "نقض حق نشر",
  other: "سایر موارد",
};

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { isAdmin, loading: roleLoading, userId } = useUserRole();
  const { isOnline } = useOfflineStatus();
  const [selectedArticle, setSelectedArticle] = useState<AdminArticle | null>(null);
  const [articleToDelete, setArticleToDelete] = useState<Pick<AdminArticle, "id" | "title"> | null>(null);
  const [commentReportToDelete, setCommentReportToDelete] = useState<LegacyReport | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<"connecting" | "live" | "offline">("connecting");

  const requestedTab = searchParams.get("tab") || "stats";
  const activeTab: AdminTab = ADMIN_TABS.includes(requestedTab as AdminTab) ? requestedTab as AdminTab : "stats";
  const searchQuery = searchParams.get("q") || "";
  const isArticleTab = ARTICLE_TABS.includes(activeTab as AdminArticleStatus);

  useEffect(() => {
    if (roleLoading) return;
    if (!userId) {
      navigate("/auth", { replace: true, state: { from: "/admin" } });
    } else if (!isAdmin) {
      toast({ title: "دسترسی غیرمجاز", description: "این بخش فقط برای مدیران است", variant: "destructive" });
      navigate("/", { replace: true });
    }
  }, [isAdmin, navigate, roleLoading, toast, userId]);

  const statsQuery = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: fetchAdminDashboardStats,
    enabled: isAdmin,
    refetchInterval: 60_000,
  });

  const articlesQuery = useQuery({
    queryKey: ["admin", "articles", activeTab],
    queryFn: () => fetchAdminArticles(activeTab as AdminArticleStatus),
    enabled: isAdmin && isArticleTab,
    refetchInterval: isArticleTab ? 60_000 : false,
  });

  const legacyReportsQuery = useQuery({
    queryKey: ["admin", "legacy-reports"],
    queryFn: fetchLegacyReports,
    enabled: isAdmin && activeTab === "reports",
    refetchInterval: activeTab === "reports" ? 60_000 : false,
  });

  useEffect(() => {
    if (!isAdmin || !userId) return;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let hasSubscribed = false;
    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ["admin"], refetchType: "active" });
      }, 500);
    };

    const channel = supabase
      .channel(`admin-dashboard-live-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "articles" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "comments" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "reported_comments" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "reported_articles" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "content_reports" }, scheduleRefresh)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtimeStatus("live");
          if (hasSubscribed) scheduleRefresh();
          hasSubscribed = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setRealtimeStatus("offline");
        } else {
          setRealtimeStatus("connecting");
        }
      });

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      supabase.removeChannel(channel);
    };
  }, [isAdmin, queryClient, userId]);

  const setActiveTab = (tab: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("tab", tab);
      if (!ARTICLE_TABS.includes(tab as AdminArticleStatus)) next.delete("q");
      return next;
    }, { replace: true });
  };

  const setSearchQuery = (query: string) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (query) next.set("q", query);
      else next.delete("q");
      return next;
    }, { replace: true });
  };

  const refreshDashboard = async () => {
    setRefreshing(true);
    try {
      await queryClient.refetchQueries({ queryKey: ["admin"], type: "active" });
    } finally {
      setRefreshing(false);
    }
  };

  const deleteArticleMutation = useMutation({
    mutationFn: async (articleId: string) => {
      const { error } = await supabase.from("articles").delete().eq("id", articleId);
      if (error) throw error;
    },
    onMutate: async (articleId) => {
      await queryClient.cancelQueries({ queryKey: ["admin", "articles"] });
      const previous = queryClient.getQueriesData<AdminArticle[]>({ queryKey: ["admin", "articles"] });
      queryClient.setQueriesData<AdminArticle[]>({ queryKey: ["admin", "articles"] }, (old) => old?.filter((article) => article.id !== articleId));
      return { previous };
    },
    onError: (error, _articleId, context) => {
      context?.previous.forEach(([key, data]) => queryClient.setQueryData(key, data));
      toast({ title: "مقاله حذف نشد", description: error.message, variant: "destructive" });
    },
    onSuccess: () => {
      setArticleToDelete(null);
      toast({ title: "مقاله حذف شد", description: "فهرست‌ها و صفحه اصلی به‌روز می‌شوند" });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      queryClient.invalidateQueries({ queryKey: ["articles-smart-feed"] });
      queryClient.invalidateQueries({ queryKey: ["articles-published"] });
    },
  });

  const dismissReportMutation = useMutation({
    mutationFn: async (report: LegacyReport) => {
      const table = report.kind === "comment" ? "reported_comments" : "reported_articles";
      const { error } = await supabase.from(table).delete().eq("id", report.id);
      if (error) throw error;
    },
    onSuccess: (_data, report) => {
      queryClient.setQueryData<LegacyReport[]>(["admin", "legacy-reports"], (old) => old?.filter((item) => item.id !== report.id));
      queryClient.invalidateQueries({ queryKey: ["admin", "stats"] });
      toast({ title: "گزارش بسته شد" });
    },
    onError: (error) => toast({ title: "گزارش بسته نشد", description: error.message, variant: "destructive" }),
  });

  const deleteCommentMutation = useMutation({
    mutationFn: async (report: LegacyReport) => {
      const { error } = await supabase.from("comments").delete().eq("id", report.contentId);
      if (error) throw error;
      const { error: reportError } = await supabase.from("reported_comments").delete().eq("id", report.id);
      if (reportError) throw reportError;
    },
    onSuccess: (_data, report) => {
      setCommentReportToDelete(null);
      queryClient.setQueryData<LegacyReport[]>(["admin", "legacy-reports"], (old) => old?.filter((item) => item.id !== report.id));
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      toast({ title: "نظر حذف شد", description: "گزارش مرتبط نیز بسته شد" });
    },
    onError: (error) => toast({ title: "نظر حذف نشد", description: error.message, variant: "destructive" }),
  });

  const filteredArticles = useMemo(() => {
    const articles = articlesQuery.data || [];
    const query = searchQuery.trim().toLocaleLowerCase("fa");
    if (!query) return articles;
    return articles.filter((article) =>
      article.title.toLocaleLowerCase("fa").includes(query) ||
      (article.profiles?.display_name || "").toLocaleLowerCase("fa").includes(query)
    );
  }, [articlesQuery.data, searchQuery]);

  if (roleLoading || !isAdmin) return <FullPageLoader />;

  const stats = statsQuery.data;
  const legacyReportCount = (stats?.reportedComments || 0) + (stats?.reportedArticles || 0);
  const totalOpenReports = legacyReportCount + (stats?.openContentReports || 0);
  const live = isOnline && realtimeStatus === "live";
  const lastUpdated = statsQuery.dataUpdatedAt
    ? new Date(statsQuery.dataUpdatedAt).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" })
    : "—";

  return (
    <div className="min-h-screen bg-background" dir="rtl">
      <header className="sticky top-0 z-50 border-b border-border/60 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-3 sm:px-6">
          <Button variant="ghost" size="icon" onClick={() => navigate(-1)} aria-label="بازگشت" className="h-11 w-11 rounded-full">
            <ArrowRight size={20} />
          </Button>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary"><Shield size={16} /></span>
            <h1 className="text-sm font-bold sm:text-base">مدیریت نوبهار</h1>
          </div>
          <Button variant="ghost" size="icon" onClick={refreshDashboard} disabled={refreshing || !isOnline} aria-label="بروزرسانی اطلاعات" className="h-11 w-11 rounded-full">
            <RefreshCw size={18} className={refreshing ? "animate-spin" : ""} />
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-3 pb-24 pt-4 sm:px-6 sm:pt-6">
        <section className="overflow-hidden rounded-3xl border border-primary/15 bg-gradient-to-br from-primary/10 via-card to-accent/5 p-5 shadow-sm sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-primary">
                <ShieldCheck size={20} />
                <span className="text-xs font-semibold">مرکز نظارت و انتشار</span>
              </div>
              <h2 className="text-xl font-black leading-relaxed sm:text-2xl">جامعه علمی، با مدیریت دقیق‌تر</h2>
              <p className="max-w-xl text-xs leading-6 text-muted-foreground sm:text-sm">مقالات را بررسی کنید، گزارش‌ها را پیگیری نمایید و نبض نوبهار را در یک نگاه ببینید.</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 text-[11px]">
              <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium", live ? "border-primary/20 bg-primary/10 text-primary" : "border-warning/30 bg-warning/10 text-warning")}>
                <span className={cn("h-2 w-2 rounded-full", live ? "animate-pulse bg-primary" : "bg-warning")} />
                {!isOnline ? "آفلاین" : live ? "زنده" : "اتصال مجدد…"}
              </span>
              <span className="rounded-full border border-border/60 bg-background/60 px-3 py-1.5 text-muted-foreground">آخرین دریافت: {lastUpdated}</span>
            </div>
          </div>
          <div className="mt-5 flex flex-col gap-2 border-t border-primary/10 pt-4 sm:flex-row">
            {(stats?.pendingArticles || 0) > 0 && (
              <Button onClick={() => setActiveTab("pending")} className="h-11 justify-between rounded-xl px-4">
                <span>بررسی مقالات در انتظار</span>
                <span className="rounded-full bg-primary-foreground/15 px-2 py-0.5 text-xs">{toPersianNumber(stats?.pendingArticles || 0)}</span>
              </Button>
            )}
            {totalOpenReports > 0 && (
              <Button variant="outline" onClick={() => setActiveTab("content-reports")} className="h-11 justify-between rounded-xl border-destructive/20 bg-background/70 px-4 text-destructive hover:bg-destructive/10">
                <span>پیگیری گزارش‌های باز</span>
                <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs">{toPersianNumber(totalOpenReports)}</span>
              </Button>
            )}
            {stats && stats.pendingArticles === 0 && totalOpenReports === 0 && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground"><CheckCircle size={16} className="text-primary" /> همه موارد بررسی شده‌اند؛ جامعه در وضعیت آرام است.</p>
            )}
          </div>
        </section>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <div className="-mx-3 overflow-x-auto px-3 pb-2 scrollbar-none sm:mx-0 sm:px-0">
            <TabsList className="flex h-auto w-max min-w-full gap-1 rounded-2xl border border-border/50 bg-muted/40 p-1.5 sm:grid sm:grid-cols-7">
              {[
                { value: "stats", icon: TrendingUp, label: "نمای کلی" },
                { value: "analytics", icon: BarChart3, label: "تحلیل‌ها" },
                { value: "pending", icon: Clock, label: "در انتظار", badge: stats?.pendingArticles },
                { value: "published", icon: CheckCircle, label: "منتشرشده" },
                { value: "rejected", icon: XCircle, label: "ردشده" },
                { value: "reports", icon: Inbox, label: "گزارش‌ها", badge: legacyReportCount },
                { value: "content-reports", icon: Flag, label: "مدیریت گزارش", badge: stats?.openContentReports },
              ].map(({ value, icon: Icon, label, badge }) => (
                <TabsTrigger key={value} value={value} className="relative min-h-11 gap-1.5 rounded-xl px-3 text-xs data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-sm sm:px-1.5">
                  <Icon size={15} />
                  <span>{label}</span>
                  {!!badge && badge > 0 && <span className="min-w-5 rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-bold leading-4 text-destructive-foreground">{toPersianNumber(badge > 99 ? "۹۹+" : badge)}</span>}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <TabsContent value="stats" className="mt-4">
            {statsQuery.isPending ? <StatsSkeleton /> : statsQuery.isError ? (
              <ErrorState message="آمار دریافت نشد؛ اتصال را بررسی و دوباره تلاش کنید." onRetry={statsQuery.refetch} />
            ) : stats ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <StatCard icon={FileText} label="مقالات منتشرشده" value={stats.totalArticles} onClick={() => setActiveTab("published")} />
                  <StatCard icon={Users} label="نویسندگان و کاربران" value={stats.totalUsers} />
                  <StatCard icon={Eye} label="مجموع بازدیدها" value={stats.totalViews} />
                  <StatCard icon={MessageCircle} label="گفتگوها" value={stats.totalComments} />
                  <StatCard icon={ThumbsUp} label="واکنش‌ها" value={stats.totalReactions} />
                  <StatCard icon={Bookmark} label="ذخیره‌ها" value={stats.totalBookmarks} />
                  <StatCard icon={Clock} label="در انتظار بررسی" value={stats.pendingArticles} variant={stats.pendingArticles ? "warning" : "default"} onClick={() => setActiveTab("pending")} />
                  <StatCard icon={Flag} label="گزارش‌های باز" value={totalOpenReports} variant={totalOpenReports ? "danger" : "default"} onClick={() => setActiveTab("content-reports")} />
                </div>
                <div className="flex items-center justify-between rounded-2xl border border-border/50 bg-muted/20 px-4 py-3 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-2"><RefreshCw size={14} /> به‌روزرسانی خودکار هر {toPersianNumber(60)} ثانیه</span>
                  <span className={live ? "text-primary" : "text-warning"}>{live ? "دریافت لحظه‌ای فعال است" : "به‌روزرسانی دوره‌ای فعال است"}</span>
                </div>
              </div>
            ) : null}
          </TabsContent>

          <TabsContent value="analytics" className="mt-4"><AdminAnalyticsDashboard /></TabsContent>
          <TabsContent value="content-reports" className="mt-4"><ReportManagement /></TabsContent>

          <TabsContent value="reports" className="mt-4">
            {legacyReportsQuery.isPending ? <ListSkeleton /> : legacyReportsQuery.isError ? (
              <ErrorState message="فهرست گزارش‌ها دریافت نشد." onRetry={legacyReportsQuery.refetch} />
            ) : !legacyReportsQuery.data?.length ? (
              <EmptyState icon={ShieldCheck} title="گزارشی باقی نمانده" description="گزارش‌های نظر و مقاله بررسی شده‌اند." />
            ) : (
              <div className="space-y-3">
                <SectionHeading icon={Inbox} title="گزارش‌های دریافتی" description="گزارش نظرها و مقاله‌ها را بررسی و رسیدگی کنید." />
                {legacyReportsQuery.data.map((report) => (
                  <article key={`${report.kind}-${report.id}`} className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
                    <div className="flex items-start gap-3">
                      <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", report.kind === "comment" ? "bg-primary/10 text-primary" : "bg-warning/10 text-warning")}>
                        {report.kind === "comment" ? <MessageCircle size={17} /> : <FileText size={17} />}
                      </span>
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="font-semibold text-foreground">{report.kind === "comment" ? "گزارش نظر" : "گزارش مقاله"}</span>
                          <span>·</span><span>{formatSolarShort(report.createdAt)}</span>
                          {report.reporterName && <><span>·</span><span>توسط {report.reporterName}</span></>}
                        </div>
                        <p className="line-clamp-3 text-sm font-medium leading-7">{report.content}</p>
                        {report.articleTitle && report.kind === "comment" && <p className="line-clamp-1 text-[11px] text-muted-foreground">در مقاله: {report.articleTitle}</p>}
                        {report.reason && <p className="rounded-xl bg-muted/60 px-3 py-2 text-[11px] leading-5 text-muted-foreground">دلیل: {reportReasons[report.reason] || report.reason}</p>}
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/40 pt-3">
                      {report.articleId && <Button asChild variant="ghost" size="sm" className="h-10 gap-1"><Link to={`/article/${report.articleId}`} target="_blank">مشاهده<ChevronLeft size={14} /></Link></Button>}
                      <Button variant="outline" size="sm" className="h-10" disabled={dismissReportMutation.isPending} onClick={() => dismissReportMutation.mutate(report)}>بستن گزارش</Button>
                      {report.kind === "comment" ? (
                        <Button variant="destructive" size="sm" className="h-10 gap-1.5" onClick={() => setCommentReportToDelete(report)}><Trash2 size={14} />حذف نظر</Button>
                      ) : (
                        <Button variant="destructive" size="sm" className="h-10 gap-1.5" onClick={() => setArticleToDelete({ id: report.contentId, title: report.articleTitle || "این مقاله" })}><Trash2 size={14} />حذف مقاله</Button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </TabsContent>

          {ARTICLE_TABS.map((tab) => (
            <TabsContent key={tab} value={tab} className="mt-4 space-y-4">
              <div className="relative">
                <Search className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" size={17} />
                <Input value={activeTab === tab ? searchQuery : ""} onChange={(event) => setSearchQuery(event.target.value)} placeholder="جستجو در عنوان یا نام نویسنده…" className="h-12 rounded-2xl border-border/60 bg-card pl-11 pr-10 shadow-sm" aria-label="جستجوی مقالات" />
                {activeTab === tab && searchQuery && <button onClick={() => setSearchQuery("")} aria-label="پاک کردن جستجو" className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"><X size={16} /></button>}
              </div>
              {articlesQuery.isPending ? <ListSkeleton /> : articlesQuery.isError ? (
                <ErrorState message="فهرست مقالات دریافت نشد." onRetry={articlesQuery.refetch} />
              ) : filteredArticles.length === 0 ? (
                <EmptyState icon={searchQuery ? Search : FileText} title={searchQuery ? "نتیجه‌ای پیدا نشد" : tab === "pending" ? "صف بررسی خالی است" : "مقاله‌ای موجود نیست"} description={searchQuery ? "عبارت دیگری را امتحان کنید یا جستجو را پاک نمایید." : tab === "pending" ? "همه مقالات ارسالی بررسی شده‌اند." : "مقالات این وضعیت در اینجا نمایش داده می‌شوند."} />
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
                    <span>{toPersianNumber(filteredArticles.length)} مقاله{searchQuery ? " مطابق جستجو" : ""}</span>
                    <span>برای بررسی، مقاله را انتخاب کنید</span>
                  </div>
                  {filteredArticles.map((article) => <ArticleAdminCard key={article.id} article={article} tab={tab} onReview={() => setSelectedArticle(article)} onDelete={() => setArticleToDelete(article)} />)}
                </div>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </main>

      {selectedArticle && <ReviewModal article={selectedArticle} onClose={() => setSelectedArticle(null)} onComplete={() => { setSelectedArticle(null); queryClient.invalidateQueries({ queryKey: ["admin"] }); queryClient.invalidateQueries({ queryKey: ["articles-smart-feed"] }); }} />}

      <AlertDialog open={!!articleToDelete} onOpenChange={(open) => { if (!open && !deleteArticleMutation.isPending) setArticleToDelete(null); }}>
        <AlertDialogContent dir="rtl" className="rounded-3xl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle className="flex items-center gap-2"><Trash2 className="text-destructive" size={20} />حذف دائمی مقاله</AlertDialogTitle>
            <AlertDialogDescription className="leading-7">مقاله «{articleToDelete?.title}» برای همیشه حذف می‌شود. این عمل قابل بازگشت نیست.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:space-x-0">
            <AlertDialogCancel disabled={deleteArticleMutation.isPending}>انصراف</AlertDialogCancel>
            <AlertDialogAction disabled={deleteArticleMutation.isPending} onClick={(event) => { event.preventDefault(); if (articleToDelete) deleteArticleMutation.mutate(articleToDelete.id); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{deleteArticleMutation.isPending ? "در حال حذف…" : "حذف دائمی"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!commentReportToDelete} onOpenChange={(open) => { if (!open && !deleteCommentMutation.isPending) setCommentReportToDelete(null); }}>
        <AlertDialogContent dir="rtl" className="rounded-3xl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>حذف نظر گزارش‌شده</AlertDialogTitle>
            <AlertDialogDescription className="leading-7">این نظر برای همیشه حذف و گزارش مرتبط با آن بسته می‌شود.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:space-x-0">
            <AlertDialogCancel disabled={deleteCommentMutation.isPending}>انصراف</AlertDialogCancel>
            <AlertDialogAction disabled={deleteCommentMutation.isPending} onClick={(event) => { event.preventDefault(); if (commentReportToDelete) deleteCommentMutation.mutate(commentReportToDelete); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">{deleteCommentMutation.isPending ? "در حال حذف…" : "حذف نظر"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ArticleAdminCard({ article, tab, onReview, onDelete }: { article: AdminArticle; tab: AdminArticleStatus; onReview: () => void; onDelete: () => void }) {
  const totalScore = (article.editorial_score_science || 0) + (article.editorial_score_ethics || 0) + (article.editorial_score_writing || 0) + (article.editorial_score_timing || 0) + (article.editorial_score_innovation || 0);
  return (
    <article className="group rounded-2xl border border-border/60 bg-card p-4 shadow-sm transition-all hover:border-primary/25 hover:shadow-md">
      <div className="flex items-start gap-3">
        <button onClick={onReview} className="min-w-0 flex-1 space-y-2 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 font-bold text-primary">{article.profiles?.display_name?.charAt(0) || "؟"}</span>
            <span className="font-medium text-foreground">{article.profiles?.display_name || "ناشناس"}</span><span>·</span><span>{formatSolarShort(article.created_at)}</span>
          </div>
          <h3 className="line-clamp-2 text-sm font-bold leading-6 transition-colors group-hover:text-primary sm:text-base">{article.title}</h3>
          <p className="line-clamp-2 text-xs leading-6 text-muted-foreground">{article.content.replace(/<[^>]*>/g, " ")}</p>
        </button>
        <Button variant="ghost" size="icon" onClick={onDelete} aria-label={`حذف مقاله ${article.title}`} className="h-11 w-11 shrink-0 rounded-xl text-destructive/70 hover:bg-destructive/10 hover:text-destructive"><Trash2 size={17} /></Button>
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-border/40 pt-3">
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className={cn("rounded-full px-2 py-1", tab === "pending" ? "bg-warning/10 text-warning" : tab === "published" ? "bg-primary/10 text-primary" : "bg-destructive/10 text-destructive")}>{tab === "pending" ? "در انتظار" : tab === "published" ? "منتشرشده" : "ردشده"}</span>
          {!!article.view_count && <span className="flex items-center gap-1"><Eye size={12} />{toPersianNumber(article.view_count)}</span>}
          {totalScore > 0 && <span className="font-bold text-primary">{toPersianNumber(totalScore)}/{toPersianNumber(50)}</span>}
        </div>
        <Button variant="ghost" size="sm" onClick={onReview} className="h-9 gap-1 text-primary">بررسی<ChevronLeft size={14} /></Button>
      </div>
    </article>
  );
}

function StatCard({ icon: Icon, label, value, variant = "default", onClick }: { icon: LucideIcon; label: string; value: number; variant?: "default" | "warning" | "danger"; onClick?: () => void }) {
  const content = <><div className="flex items-center justify-between gap-2"><span className={cn("flex h-10 w-10 items-center justify-center rounded-2xl", variant === "warning" ? "bg-warning/15 text-warning" : variant === "danger" ? "bg-destructive/15 text-destructive" : "bg-primary/10 text-primary")}><Icon size={19} /></span>{onClick && <ChevronLeft size={15} className="text-muted-foreground/50" />}</div><div><p className="text-2xl font-black tabular-nums sm:text-3xl">{value.toLocaleString("fa-IR")}</p><p className="mt-1 text-[11px] font-medium text-muted-foreground sm:text-xs">{label}</p></div></>;
  const classes = cn("rounded-2xl border p-4 text-right shadow-sm transition-all sm:p-5", variant === "warning" ? "border-warning/25 bg-warning/5" : variant === "danger" ? "border-destructive/25 bg-destructive/5" : "border-border/60 bg-card", onClick && "hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring");
  return onClick ? <button onClick={onClick} className={cn(classes, "flex w-full flex-col justify-between gap-4")}>{content}</button> : <div className={cn(classes, "flex flex-col justify-between gap-4")}>{content}</div>;
}

function SectionHeading({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return <div className="flex items-center gap-3 px-1 py-2"><span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon size={18} /></span><div><h3 className="text-sm font-bold">{title}</h3><p className="mt-1 text-[11px] text-muted-foreground">{description}</p></div></div>;
}

function EmptyState({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return <div className="rounded-3xl border border-dashed border-border bg-muted/10 px-5 py-14 text-center"><span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><Icon size={24} /></span><h3 className="text-sm font-bold">{title}</h3><p className="mt-2 text-xs leading-6 text-muted-foreground">{description}</p></div>;
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div role="alert" className="rounded-2xl border border-destructive/25 bg-destructive/5 p-5 text-center"><AlertCircle className="mx-auto text-destructive" size={24} /><p className="mt-3 text-sm font-medium">{message}</p><Button variant="outline" onClick={onRetry} className="mt-4 gap-2"><RefreshCw size={15} />تلاش دوباره</Button></div>;
}

function FullPageLoader() {
  return <div className="flex min-h-screen items-center justify-center bg-background"><div className="space-y-3 text-center"><div className="mx-auto h-9 w-9 animate-spin rounded-full border-2 border-primary border-t-transparent" /><p className="text-xs text-muted-foreground">در حال بررسی دسترسی مدیریت…</p></div></div>;
}

function StatsSkeleton() {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, index) => <Skeleton key={index} className="h-36 rounded-2xl" />)}</div>;
}

function ListSkeleton() {
  return <div className="space-y-3">{Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-36 rounded-2xl" />)}</div>;
}
