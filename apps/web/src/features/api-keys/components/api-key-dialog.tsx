"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { ApiScope } from "@aoe/shared";
import type { ApiKeyDto, CreatedApiKeyResponse } from "@/lib/api/dto";
import { fromIstDateInput, toIstDateInput } from "@/lib/format/ist";
import { useCreateApiKey, usePatchApiKey } from "@/features/api-keys/hooks";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ScopePicker } from "./scope-picker";
import { ApiKeyReveal } from "./api-key-reveal";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  scopes: z.array(z.string()).min(1, "Pick at least one scope"),
  expiresAt: z.string(),
  rateLimitPerMin: z.number({ error: "Enter a number" }).int().min(1).max(100_000),
  isActive: z.boolean(),
});
type Values = z.infer<typeof schema>;

const toValues = (k: ApiKeyDto | null): Values => ({
  name: k?.name ?? "",
  scopes: k?.scopes ?? [],
  expiresAt: toIstDateInput(k?.expiresAt),
  rateLimitPerMin: k?.rateLimitPerMin ?? 600,
  isActive: k?.isActive ?? true,
});

interface ApiKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  apiKey: ApiKeyDto | null;
}

export function ApiKeyDialog({ open, onOpenChange, apiKey }: ApiKeyDialogProps) {
  const create = useCreateApiKey();
  const patch = usePatchApiKey();
  const mutation = apiKey ? patch : create;
  const [created, setCreated] = useState<CreatedApiKeyResponse | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toValues(apiKey) });
  const { errors } = form.formState;
  const [scopes, isActive] = form.watch(["scopes", "isActive"]);

  useEffect(() => {
    if (open) {
      form.reset(toValues(apiKey));
      setCreated(null);
      create.reset();
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, apiKey?.id]);

  const onSubmit = form.handleSubmit(async (v) => {
    const common = { name: v.name, scopes: v.scopes as ApiScope[], rateLimitPerMin: v.rateLimitPerMin, expiresAt: fromIstDateInput(v.expiresAt, true) };
    try {
      if (apiKey) {
        await patch.mutateAsync({ id: apiKey.id, body: { ...common, isActive: v.isActive } });
        toast.success(`Saved ${v.name}`);
        onOpenChange(false);
      } else {
        setCreated(await create.mutateAsync(common));
        toast.success(`Created ${v.name}`);
      }
    } catch {
      /* rendered below */
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Key created</DialogTitle>
              <DialogDescription>Shown once. Rotate the key if you lose it.</DialogDescription>
            </DialogHeader>
            <ApiKeyReveal apiKey={created.key} name={created.name} />
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <DialogHeader>
              <DialogTitle>{apiKey ? `Edit ${apiKey.name}` : "New API key"}</DialogTitle>
              <DialogDescription>Keys authenticate n8n, Flowmattic and other integrations with the `x-api-key` header.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="ak-name">Name</Label>
              <Input id="ak-name" autoFocus placeholder="n8n production" aria-invalid={Boolean(errors.name)} {...form.register("name")} />
              {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label>Scopes</Label>
              <ScopePicker value={scopes} onChange={(s) => form.setValue("scopes", s, { shouldValidate: form.formState.isSubmitted })} />
              {errors.scopes ? <p className="text-xs text-destructive">{errors.scopes.message}</p> : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ak-expires">Expires (IST, optional)</Label>
                <Input id="ak-expires" type="date" {...form.register("expiresAt")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ak-rate">Rate limit / minute</Label>
                <Input id="ak-rate" type="number" min={1} max={100000} aria-invalid={Boolean(errors.rateLimitPerMin)} {...form.register("rateLimitPerMin", { valueAsNumber: true })} />
                {errors.rateLimitPerMin ? <p className="text-xs text-destructive">{errors.rateLimitPerMin.message}</p> : null}
              </div>
            </div>
            {apiKey ? (
              <div className="flex items-center gap-2">
                <Switch id="ak-active" checked={isActive} onCheckedChange={(c) => form.setValue("isActive", c)} />
                <Label htmlFor="ak-active" className="font-normal">
                  Active
                </Label>
              </div>
            ) : null}
            {mutation.isError ? <ProblemError error={mutation.error} compact /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
                Cancel
              </Button>
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {apiKey ? "Save" : "Create key"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
