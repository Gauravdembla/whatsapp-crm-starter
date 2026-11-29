"use client";

import { useEffect, useState } from "react";
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer } from "recharts";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { PersonalInformationDto, PutPersonalInformationBody } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatRelative } from "@/lib/format/date";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePersonalInformation, usePutPersonalInformation } from "../../hooks";

const SCORES = [
  { key: "health", label: "Health" },
  { key: "money", label: "Money" },
  { key: "career", label: "Career" },
  { key: "relationship", label: "Relationship" },
  { key: "emotion", label: "Emotion" },
  { key: "spirituality", label: "Spirituality" },
] as const;
const TOGGLES = [
  { key: "onWhatsapp", label: "On WhatsApp" },
  { key: "hubLoggedIn", label: "Logged in to the hub" },
  { key: "inTelegramGroup", label: "In the Telegram group" },
] as const;

type Draft = PutPersonalInformationBody;
const toDraft = (pi: PersonalInformationDto): Draft => ({
  onWhatsapp: pi.onWhatsapp, hubLoggedIn: pi.hubLoggedIn, inTelegramGroup: pi.inTelegramGroup,
  health: pi.health, money: pi.money, career: pi.career, relationship: pi.relationship, emotion: pi.emotion, spirituality: pi.spirituality, remark: pi.remark,
});

/** Six 0–10 wellbeing sliders + presence toggles + remark, with a polar chart of the scores. */
export function PersonalInfoTab({ contactId }: { contactId: string }) {
  const q = usePersonalInformation(contactId);
  const put = usePutPersonalInformation(contactId);
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (q.data) setDraft(toDraft(q.data));
  }, [q.data]);

  if (q.isError) return <ProblemError error={q.error} />;
  if (!draft) return <Skeleton className="h-64 w-full" />;
  const dirty = q.data ? JSON.stringify(draft) !== JSON.stringify(toDraft(q.data)) : false;
  const chart = SCORES.map((s) => ({ axis: s.label, score: draft[s.key] ?? 0 }));
  const save = () =>
    put
      .mutateAsync(draft)
      .then(() => toast.success("Personal information saved"))
      .catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Wellbeing scores (0–10)</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {SCORES.map((s) => {
              const v = draft[s.key];
              return (
                <div key={s.key} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor={`pi-${s.key}`}>{s.label}</Label>
                    <span className="text-sm tabular-nums text-muted-foreground">{v ?? "—"}</span>
                  </div>
                  <input
                    id={`pi-${s.key}`}
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={v ?? 0}
                    onChange={(e) => setDraft({ ...draft, [s.key]: Number(e.target.value) })}
                    className="w-full accent-primary"
                    aria-valuemin={0}
                    aria-valuemax={10}
                    aria-valuenow={v ?? 0}
                  />
                </div>
              );
            })}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Presence</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-3">
            {TOGGLES.map((t) => (
              <Label key={t.key} htmlFor={`pi-${t.key}`} className="flex items-center gap-2 font-normal">
                <Switch id={`pi-${t.key}`} checked={draft[t.key] === true} onCheckedChange={(on) => setDraft({ ...draft, [t.key]: on })} />
                {t.label}
              </Label>
            ))}
          </CardContent>
        </Card>
        <div className="space-y-1.5">
          <Label htmlFor="pi-remark">Remark</Label>
          <Textarea id="pi-remark" rows={3} value={draft.remark ?? ""} onChange={(e) => setDraft({ ...draft, remark: e.target.value || null })} />
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={!dirty || put.isPending}>
            {put.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Save
          </Button>
          {q.data?.updatedAt ? <span className="text-xs text-muted-foreground">Last updated {formatRelative(q.data.updatedAt)}</span> : null}
        </div>
      </div>
      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="text-base">Balance wheel</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={chart} outerRadius="75%">
                <PolarGrid stroke="var(--border)" />
                <PolarAngleAxis dataKey="axis" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
                <PolarRadiusAxis domain={[0, 10]} tick={false} axisLine={false} />
                <Radar dataKey="score" stroke="var(--primary)" fill="var(--primary)" fillOpacity={0.25} isAnimationActive={false} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
