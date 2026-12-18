import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrentUser } from "@/hooks/use-current-user";
import { errMsg } from "@/lib/queries";
import { formatDate } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/website")({
  head: () => ({
    meta: [
      { title: "Website CMS — C & E Law LLP" },
      { name: "description", content: "Publish attorney profiles and legal insight articles to celawllp.com." },
    ],
  }),
  component: WebsiteCmsPage,
});

const slugify = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const emptyAttorney = {
  full_name: "",
  slug: "",
  role_title: "",
  email: "",
  phone: "",
  short_bio: "",
  full_bio: "",
  specializations: "",
  education: "",
  admissions: "",
  display_order: "0",
  is_published: true,
  photo_path: "",
  cv_path: "",
};

const emptyPost = {
  title: "",
  slug: "",
  category: "Legal Updates",
  excerpt: "",
  content_md: "",
  author_id: "",
  status: "draft" as "draft" | "published",
  cover_image_path: "",
  published_at: null as string | null,
};

function WebsiteCmsPage() {
  const qc = useQueryClient();
  const { data: me, isLoading: meLoading } = useCurrentUser();

  const attorneys = useQuery({
    queryKey: ["cms-attorneys"],
    enabled: Boolean(me?.isAdmin),
    queryFn: async () => {
      const { data, error } = await supabase.from("cms_attorneys").select("*").order("display_order").order("full_name");
      if (error) throw error;
      return data;
    },
  });

  const posts = useQuery({
    queryKey: ["cms-posts"],
    enabled: Boolean(me?.isAdmin),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cms_posts")
        .select("*, author:cms_attorneys(full_name)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const [attOpen, setAttOpen] = useState(false);
  const [attEditId, setAttEditId] = useState<string | null>(null);
  const [attForm, setAttForm] = useState(emptyAttorney);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [cvFile, setCvFile] = useState<File | null>(null);

  const [postOpen, setPostOpen] = useState(false);
  const [postEditId, setPostEditId] = useState<string | null>(null);
  const [postForm, setPostForm] = useState(emptyPost);
  const [coverFile, setCoverFile] = useState<File | null>(null);

  async function uploadPublicAsset(folder: string, file: File): Promise<string> {
    const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
    const path = `${folder}/${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from("public-assets").upload(path, file, { contentType: file.type, upsert: true });
    if (error) throw error;
    const { data } = supabase.storage.from("public-assets").getPublicUrl(path);
    return data.publicUrl;
  }

  const saveAttorney = useMutation({
    mutationFn: async () => {
      let photo_path = attForm.photo_path || null;
      let cv_path = attForm.cv_path || null;
      if (photoFile) photo_path = await uploadPublicAsset("attorneys", photoFile);
      if (cvFile) cv_path = await uploadPublicAsset("cvs", cvFile);

      const payload = {
        full_name: attForm.full_name.trim(),
        slug: slugify(attForm.slug || attForm.full_name),
        role_title: attForm.role_title.trim(),
        email: attForm.email.trim().toLowerCase(),
        phone: attForm.phone.trim() || null,
        short_bio: attForm.short_bio.trim(),
        full_bio: attForm.full_bio.trim(),
        specializations: attForm.specializations
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        education: attForm.education
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        admissions: attForm.admissions
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        display_order: Number(attForm.display_order) || 0,
        is_published: attForm.is_published,
        photo_path,
        cv_path,
      };

      const res = attEditId
        ? await supabase.from("cms_attorneys").update(payload).eq("id", attEditId)
        : await supabase.from("cms_attorneys").insert(payload);
      if (res.error) throw res.error;
    },
    onSuccess: () => {
      toast.success(attEditId ? "Attorney profile updated" : "Attorney profile created");
      qc.invalidateQueries({ queryKey: ["cms-attorneys"] });
      setAttOpen(false);
      setAttEditId(null);
      setAttForm(emptyAttorney);
      setPhotoFile(null);
      setCvFile(null);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const deleteAttorney = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("cms_attorneys").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Attorney removed");
      qc.invalidateQueries({ queryKey: ["cms-attorneys"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const savePost = useMutation({
    mutationFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      let cover_image_path = postForm.cover_image_path || null;
      if (coverFile) cover_image_path = await uploadPublicAsset("blog", coverFile);

      const payload = {
        title: postForm.title.trim(),
        slug: slugify(postForm.slug || postForm.title),
        category: postForm.category,
        excerpt: postForm.excerpt.trim(),
        content_md: postForm.content_md,
        author_id: postForm.author_id || null,
        status: postForm.status,
        published_at:
          postForm.status === "published"
            ? postForm.published_at ?? new Date().toISOString()
            : null,
        cover_image_path,
        ...(postEditId ? {} : { created_by: user?.id }),
      };

      const res = postEditId
        ? await supabase.from("cms_posts").update(payload).eq("id", postEditId)
        : await supabase.from("cms_posts").insert(payload);
      if (res.error) throw res.error;
    },
    onSuccess: () => {
      toast.success(postEditId ? "Article updated" : "Article created");
      qc.invalidateQueries({ queryKey: ["cms-posts"] });
      setPostOpen(false);
      setPostEditId(null);
      setPostForm(emptyPost);
      setCoverFile(null);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const deletePost = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("cms_posts").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Article deleted");
      qc.invalidateQueries({ queryKey: ["cms-posts"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  if (meLoading) return <LoadingState />;
  if (!me?.isAdmin) {
    return (
      <div>
        <PageHeader title="Website CMS" />
        <p className="text-sm text-muted-foreground">Only administrators can manage public website content.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Website CMS (celawllp.com)"
        description="Manage published attorney profiles, CVs, and Legal Insights articles displayed on the public site."
      />

      <Tabs defaultValue="attorneys">
        <TabsList>
          <TabsTrigger value="attorneys">Attorneys &amp; Partners</TabsTrigger>
          <TabsTrigger value="blog">Blog / Legal Insights</TabsTrigger>
        </TabsList>

        <TabsContent value="attorneys" className="mt-4 space-y-4">
          <div className="flex justify-end">
            <FormDialog
              open={attOpen}
              onOpenChange={(o) => {
                setAttOpen(o);
                if (!o) {
                  setAttEditId(null);
                  setAttForm(emptyAttorney);
                  setPhotoFile(null);
                  setCvFile(null);
                }
              }}
              title={attEditId ? "Edit attorney profile" : "Add attorney profile"}
              busy={saveAttorney.isPending}
              onSubmit={() => {
                if (!attForm.full_name.trim() || !attForm.role_title.trim() || !attForm.email.trim()) {
                  return toast.error("Name, title, and email are required.");
                }
                saveAttorney.mutate();
              }}
              trigger={
                <Button onClick={() => { setAttEditId(null); setAttForm(emptyAttorney); }}>
                  <Plus className="h-4 w-4" /> Add attorney
                </Button>
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name *">
                  <Input value={attForm.full_name} onChange={(e) => setAttForm({ ...attForm, full_name: e.target.value })} />
                </Field>
                <Field label="URL slug">
                  <Input
                    value={attForm.slug}
                    onChange={(e) => setAttForm({ ...attForm, slug: e.target.value })}
                    placeholder="auto-generated if blank"
                  />
                </Field>
                <Field label="Role / Title *">
                  <Input value={attForm.role_title} onChange={(e) => setAttForm({ ...attForm, role_title: e.target.value })} />
                </Field>
                <Field label="Email *">
                  <Input type="email" value={attForm.email} onChange={(e) => setAttForm({ ...attForm, email: e.target.value })} />
                </Field>
                <Field label="Phone">
                  <Input value={attForm.phone} onChange={(e) => setAttForm({ ...attForm, phone: e.target.value })} />
                </Field>
                <Field label="Display order">
                  <Input
                    type="number"
                    value={attForm.display_order}
                    onChange={(e) => setAttForm({ ...attForm, display_order: e.target.value })}
                  />
                </Field>
                <Field label="Portrait photo">
                  <Input type="file" accept="image/*" onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)} />
                </Field>
                <Field label="CV PDF (for Download CV)">
                  <Input type="file" accept="application/pdf" onChange={(e) => setCvFile(e.target.files?.[0] ?? null)} />
                </Field>
              </div>
              <Field label="Short bio">
                <Textarea rows={2} value={attForm.short_bio} onChange={(e) => setAttForm({ ...attForm, short_bio: e.target.value })} />
              </Field>
              <Field label="Full biography">
                <Textarea rows={4} value={attForm.full_bio} onChange={(e) => setAttForm({ ...attForm, full_bio: e.target.value })} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Specializations (one per line)">
                  <Textarea
                    rows={3}
                    value={attForm.specializations}
                    onChange={(e) => setAttForm({ ...attForm, specializations: e.target.value })}
                  />
                </Field>
                <Field label="Education (one per line)">
                  <Textarea rows={3} value={attForm.education} onChange={(e) => setAttForm({ ...attForm, education: e.target.value })} />
                </Field>
                <Field label="Admissions (one per line)">
                  <Textarea rows={3} value={attForm.admissions} onChange={(e) => setAttForm({ ...attForm, admissions: e.target.value })} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={attForm.is_published}
                  onChange={(e) => setAttForm({ ...attForm, is_published: e.target.checked })}
                />
                Published on celawllp.com
              </label>
            </FormDialog>
          </div>

          {attorneys.isLoading ? (
            <LoadingState />
          ) : attorneys.error ? (
            <ErrorState error={attorneys.error} onRetry={() => attorneys.refetch()} />
          ) : (
            <DataTable
              rows={attorneys.data ?? []}
              getId={(r) => r.id}
              searchText={(r) => [r.full_name, r.role_title, r.email].join(" ")}
              emptyTitle="No attorney profiles yet"
              columns={[
                { key: "ord", header: "#", cell: (r) => r.display_order },
                {
                  key: "n",
                  header: "Attorney",
                  cell: (r) => (
                    <div>
                      <p className="font-medium">{r.full_name}</p>
                      <p className="text-xs text-muted-foreground">{r.role_title}</p>
                    </div>
                  ),
                },
                { key: "e", header: "Email", cell: (r) => r.email },
                {
                  key: "pub",
                  header: "Visibility",
                  cell: (r) => <StatusBadge status={r.is_published ? "published" : "hidden"} />,
                },
                {
                  key: "act",
                  header: "",
                  cell: (r) => (
                    <div className="flex justify-end gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Edit attorney"
                        onClick={() => {
                          setAttEditId(r.id);
                          setAttForm({
                            full_name: r.full_name,
                            slug: r.slug,
                            role_title: r.role_title,
                            email: r.email,
                            phone: r.phone ?? "",
                            short_bio: r.short_bio,
                            full_bio: r.full_bio,
                            specializations: r.specializations.join("\n"),
                            education: r.education.join("\n"),
                            admissions: r.admissions.join("\n"),
                            display_order: String(r.display_order),
                            is_published: r.is_published,
                            photo_path: r.photo_path ?? "",
                            cv_path: r.cv_path ?? "",
                          });
                          setAttOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <ConfirmDialog
                        title={`Remove ${r.full_name}?`}
                        description="This removes the profile from the public website."
                        confirmLabel="Remove"
                        onConfirm={() => deleteAttorney.mutate(r.id)}
                        trigger={
                          <Button size="icon" variant="ghost" aria-label="Delete attorney">
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        }
                      />
                    </div>
                  ),
                },
              ]}
            />
          )}
        </TabsContent>

        <TabsContent value="blog" className="mt-4 space-y-4">
          <div className="flex justify-end">
            <FormDialog
              open={postOpen}
              onOpenChange={(o) => {
                setPostOpen(o);
                if (!o) {
                  setPostEditId(null);
                  setPostForm(emptyPost);
                  setCoverFile(null);
                }
              }}
              title={postEditId ? "Edit article" : "New Legal Insights article"}
              busy={savePost.isPending}
              onSubmit={() => {
                if (postForm.title.trim().length < 3) return toast.error("Enter an article title.");
                savePost.mutate();
              }}
              trigger={
                <Button onClick={() => { setPostEditId(null); setPostForm(emptyPost); }}>
                  <Plus className="h-4 w-4" /> New article
                </Button>
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Title *" className="sm:col-span-2">
                  <Input value={postForm.title} onChange={(e) => setPostForm({ ...postForm, title: e.target.value })} />
                </Field>
                <Field label="URL slug">
                  <Input
                    value={postForm.slug}
                    onChange={(e) => setPostForm({ ...postForm, slug: e.target.value })}
                    placeholder="auto-generated if blank"
                  />
                </Field>
                <Field label="Category">
                  <select className={selectClass} value={postForm.category} onChange={(e) => setPostForm({ ...postForm, category: e.target.value })}>
                    {["Legal Updates", "Conveyancing", "Litigation", "Corporate Law", "Immigration", "Case Studies"].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Author">
                  <select className={selectClass} value={postForm.author_id} onChange={(e) => setPostForm({ ...postForm, author_id: e.target.value })}>
                    <option value="">C &amp; E Editorial Team</option>
                    {attorneys.data?.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.full_name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Status">
                  <select
                    className={selectClass}
                    value={postForm.status}
                    onChange={(e) => setPostForm({ ...postForm, status: e.target.value as "draft" | "published" })}
                  >
                    <option value="draft">Draft</option>
                    <option value="published">Published</option>
                  </select>
                </Field>
                <Field label="Cover image (optional)" className="sm:col-span-2">
                  <Input type="file" accept="image/*" onChange={(e) => setCoverFile(e.target.files?.[0] ?? null)} />
                </Field>
              </div>
              <Field label="Excerpt">
                <Textarea rows={2} value={postForm.excerpt} onChange={(e) => setPostForm({ ...postForm, excerpt: e.target.value })} />
              </Field>
              <Field label="Article body (Markdown)">
                <Textarea
                  rows={8}
                  value={postForm.content_md}
                  onChange={(e) => setPostForm({ ...postForm, content_md: e.target.value })}
                  placeholder="## Heading&#10;Write your legal update here..."
                />
              </Field>
            </FormDialog>
          </div>

          {posts.isLoading ? (
            <LoadingState />
          ) : posts.error ? (
            <ErrorState error={posts.error} onRetry={() => posts.refetch()} />
          ) : (
            <DataTable
              rows={posts.data ?? []}
              getId={(r) => r.id}
              searchText={(r) => [r.title, r.category, r.slug].join(" ")}
              emptyTitle="No articles yet"
              columns={[
                {
                  key: "t",
                  header: "Title",
                  cell: (r) => (
                    <div>
                      <p className="font-medium">{r.title}</p>
                      <p className="font-mono text-xs text-muted-foreground">/blog/{r.slug}</p>
                    </div>
                  ),
                },
                { key: "c", header: "Category", cell: (r) => r.category },
                { key: "a", header: "Author", cell: (r) => r.author?.full_name ?? "Editorial", hideOnMobile: true },
                { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
                {
                  key: "d",
                  header: "Published",
                  hideOnMobile: true,
                  cell: (r) => <span className="tabular-nums">{formatDate(r.published_at)}</span>,
                },
                {
                  key: "act",
                  header: "",
                  cell: (r) => (
                    <div className="flex justify-end gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Edit article"
                        onClick={() => {
                          setPostEditId(r.id);
                          setPostForm({
                            title: r.title,
                            slug: r.slug,
                            category: r.category,
                            excerpt: r.excerpt,
                            content_md: r.content_md,
                            author_id: r.author_id ?? "",
                            status: (r.status as "draft" | "published") || "draft",
                            cover_image_path: r.cover_image_path ?? "",
                            published_at: r.published_at,
                          });
                          setPostOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <ConfirmDialog
                        title={`Delete "${r.title}"?`}
                        description="This permanently deletes the article."
                        confirmLabel="Delete"
                        onConfirm={() => deletePost.mutate(r.id)}
                        trigger={
                          <Button size="icon" variant="ghost" aria-label="Delete article">
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        }
                      />
                    </div>
                  ),
                },
              ]}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
