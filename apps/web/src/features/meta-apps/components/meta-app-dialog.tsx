"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useCreateMetaApp, usePatchMetaApp } from "@/features/meta-apps/hooks";
import type { MetaAppDto } from "@/features/meta-apps/api";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  slug: z.string().trim().regex(/^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$/, "Lowercase letters, digits and dashes (3–50 chars)"),
  appId: z.string().trim().optional(),
  appSecret: z.string().optional(),
  verifyToken: z.string().trim().optional(),
});
type Values = z.infer<typeof schema>;

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);

export function MetaAppDialog({ open, onOpenChange, app }: { open: boolean; onOpenChange: (o: boolean) => void; app?: MetaAppDto | null }) {
  const create = useCreateMetaApp();
  const patch = usePatchMetaApp();
  const editing = Boolean(app);
  const busy = create.isPending || patch.isPending;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "", slug: "", appId: "", appSecret: "", verifyToken: "" } });
  const { errors, dirtyFields } = form.formState;

  useEffect(() => {
    if (open) form.reset(app ? { name: app.name, slug: app.slug, appId: app.appId ?? "", appSecret: "", verifyToken: app.verifyToken } : { name: "", slug: "", appId: "", appSecret: "", verifyToken: "" });
  }, [open, app, form]);

  const onSubmit = form.handleSubmit(async (v) => {
    const secret = v.appSecret?.trim();
    if (secret && secret.length < 8) { form.setError("appSecret", { message: "At least 8 characters" }); return; }
    const token = v.verifyToken?.trim();
    if (token && token.length < 8) { form.setError("verifyToken", { message: "At least 8 characters" }); return; }
    try {
      const body = { name: v.name, slug: v.slug, appId: v.appId?.trim() || null, ...(secret ? { appSecret: secret } : {}), ...(token ? { verifyToken: token } : {}) };
      if (app) await patch.mutateAsync({ id: app.id, body });
      else await create.mutateAsync(body);
      toast.success(app ? "Meta app updated" : "Meta app created");
      onOpenChange(false);
    } catch {
      /* rendered by ProblemError */
    }
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${app?.name}` : "New Meta app"}</DialogTitle>
            <DialogDescription>The app that Meta sends webhooks from. The slug becomes part of the webhook URL.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ma-name">Name</Label>
            <Input id="ma-name" autoFocus aria-invalid={Boolean(errors.name)} {...form.register("name", { onChange: (e) => { if (!editing && !dirtyFields.slug) form.setValue("slug", slugify(e.target.value)); } })} />
            {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ma-slug">Slug</Label>
            <Input id="ma-slug" className="font-mono" aria-invalid={Boolean(errors.slug)} {...form.register("slug")} />
            {errors.slug ? <p className="text-xs text-destructive">{errors.slug.message}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ma-appId">Meta app ID</Label>
            <Input id="ma-appId" {...form.register("appId")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ma-secret">{editing ? "New app secret" : "App secret"}</Label>
            <Input id="ma-secret" type="password" autoComplete="off" placeholder={editing ? (app?.hasSecret ? "Unchanged" : "Not set") : ""} aria-invalid={Boolean(errors.appSecret)} {...form.register("appSecret")} />
            {errors.appSecret ? <p className="text-xs text-destructive">{errors.appSecret.message}</p> : <p className="text-xs text-muted-foreground">Used to verify X-Hub-Signature-256. Write-only.</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ma-verify">Verify token</Label>
            <Input id="ma-verify" className="font-mono" placeholder={editing ? "" : "Generated if blank"} aria-invalid={Boolean(errors.verifyToken)} {...form.register("verifyToken")} />
            {errors.verifyToken ? <p className="text-xs text-destructive">{errors.verifyToken.message}</p> : null}
          </div>
          {create.error || patch.error ? <ProblemError error={create.error ?? patch.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : null} {editing ? "Save" : "Create"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
