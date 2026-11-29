"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { GraduationCap, Loader2, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { CourseDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format/date";
import { useCourses, useCreateCourse, useDeleteCourse, usePatchCourse } from "@/features/courses/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SwitchField } from "@/components/switch-field";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  code: z.string().trim().max(50),
  active: z.boolean(),
});
type Values = z.infer<typeof schema>;
const toValues = (c: CourseDto | null): Values => ({ name: c?.name ?? "", code: c?.code ?? "", active: c?.active ?? true });

function CourseDialog({ open, onOpenChange, course }: { open: boolean; onOpenChange: (o: boolean) => void; course: CourseDto | null }) {
  const create = useCreateCourse();
  const patch = usePatchCourse();
  const mutation = course ? patch : create;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: toValues(course) });
  const { errors } = form.formState;
  const active = form.watch("active");

  useEffect(() => {
    if (open) {
      form.reset(toValues(course));
      create.reset();
      patch.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, course?.id]);

  const onSubmit = form.handleSubmit(async (v) => {
    const body = { name: v.name, code: v.code || null, active: v.active };
    try {
      if (course) await patch.mutateAsync({ id: course.id, body });
      else await create.mutateAsync(body);
      toast.success(course ? `Saved ${v.name}` : `Created ${v.name}`);
      onOpenChange(false);
    } catch {
      /* rendered below */
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{course ? `Edit ${course.name}` : "New course"}</DialogTitle>
            <DialogDescription>Courses appear on a contact&apos;s Courses tab when they enrol.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="course-name">Name</Label>
            <Input id="course-name" autoFocus aria-invalid={Boolean(errors.name)} {...form.register("name")} />
            {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-code">Code (optional)</Label>
            <Input id="course-code" placeholder="AOE-GOLD" className="font-mono text-xs" {...form.register("code")} />
          </div>
          <SwitchField id="course-active" label="Active" checked={active} onCheckedChange={(c) => form.setValue("active", c)} />
          {mutation.isError ? <ProblemError error={mutation.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null} {course ? "Save" : "Create course"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CourseActions({ course: c, onEdit }: { course: CourseDto; onEdit: (c: CourseDto) => void }) {
  const remove = useDeleteCourse();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${c.name}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={() => onEdit(c)}>
            <Pencil className="size-4" /> Edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
            <Trash2 className="size-4" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${c.name}?`}
        description={c.enrolmentCount ? `${formatCount(c.enrolmentCount)} contacts are enrolled. Consider marking it inactive instead.` : "This course has no enrolments."}
        confirmLabel="Delete"
        destructive
        onConfirm={() =>
          remove
            .mutateAsync(c.id)
            .then(() => toast.success(`${c.name} deleted`))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
    </>
  );
}

export function CoursesPage() {
  const [includeInactive, setIncludeInactive] = useState(false);
  const q = useCourses(includeInactive);
  const canWrite = useHasRole(["admin", "manager"]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CourseDto | null>(null);

  const openEdit = (c: CourseDto) => {
    setEditing(c);
    setOpen(true);
  };

  const columns = useMemo<ColumnDef<CourseDto, unknown>[]>(
    () => [
      { id: "name", header: "Name", enableHiding: false, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
      { id: "code", header: "Code", cell: ({ row }) => (row.original.code ? <code className="font-mono text-xs">{row.original.code}</code> : "—") },
      { id: "active", header: "Status", cell: ({ row }) => <StatusBadge status={row.original.active ? "active" : "inactive"} /> },
      { id: "enrolmentCount", header: "Enrolments", cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.enrolmentCount)}</span> },
      { id: "createdAt", header: "Created", cell: ({ row }) => formatDateTime(row.original.createdAt) },
      ...(canWrite ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <CourseActions course={row.original} onEdit={openEdit} /> } satisfies ColumnDef<CourseDto, unknown>] : []),
    ],
    [canWrite],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Courses"
        description="The course catalogue contacts can be enrolled in."
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
              <Plus className="size-4" /> New course
            </Button>
          ) : null
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={q.data ?? []}
        isLoading={q.isPending}
        getRowId={(c) => c.id}
        onRowClick={canWrite ? openEdit : undefined}
        initialColumnVisibility={{ createdAt: false }}
        toolbar={
          <SwitchField id="include-inactive" label="Include inactive" checked={includeInactive} onCheckedChange={setIncludeInactive} />
        }
        emptyState={<EmptyState icon={GraduationCap} title="No courses" description="Add the programmes you sell so enrolments can be tracked per contact." className="border-0" />}
      />
      <CourseDialog open={open} onOpenChange={setOpen} course={editing} />
    </div>
  );
}
