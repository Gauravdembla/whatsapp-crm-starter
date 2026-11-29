"use client";

import { useState } from "react";
import { BookOpen, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { formatDate } from "@/lib/format/date";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useEnrol, useEnrolments, useUnenrol } from "../../hooks";
import { useCourses } from "../../reference";

export function CoursesTab({ contactId }: { contactId: string }) {
  const enrolments = useEnrolments(contactId);
  const courses = useCourses();
  const enrol = useEnrol(contactId);
  const unenrol = useUnenrol(contactId);
  const [courseId, setCourseId] = useState("");
  const enrolledIds = new Set((enrolments.data ?? []).map((e) => e.course.id));
  const available = (courses.data ?? []).filter((c) => !enrolledIds.has(c.id));

  const doEnrol = () =>
    enrol
      .mutateAsync({ courseId, status: "enrolled" })
      .then(() => {
        setCourseId("");
        toast.success("Enrolled");
      })
      .catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={courseId || undefined} onValueChange={setCourseId}>
          <SelectTrigger className="w-64" aria-label="Course">
            <SelectValue placeholder={courses.isError ? "Courses couldn't be loaded" : available.length ? "Pick a course" : courses.data?.length ? "Enrolled in every course" : "No courses defined"} />
          </SelectTrigger>
          <SelectContent>
            {available.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
                {c.code ? ` (${c.code})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button onClick={doEnrol} disabled={!courseId || enrol.isPending}>
          {enrol.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Enrol
        </Button>
      </div>
      {courses.isError ? <ProblemError error={courses.error} title="The course list couldn't be loaded, so nobody can be enrolled right now" /> : null}
      {enrolments.isError ? <ProblemError error={enrolments.error} /> : null}
      {enrolments.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : enrolments.data?.length ? (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Course</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Enrolled</TableHead>
                <TableHead>Completed</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {enrolments.data.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="font-medium">
                    {e.course.name}
                    {e.course.code ? <span className="ml-1 text-xs text-muted-foreground">{e.course.code}</span> : null}
                  </TableCell>
                  <TableCell className="capitalize">{e.status}</TableCell>
                  <TableCell>{formatDate(e.enrolledAt)}</TableCell>
                  <TableCell>{formatDate(e.completedAt)}</TableCell>
                  <TableCell>{e.source ?? "—"}</TableCell>
                  <TableCell>
                    <ConfirmDialog
                      title={`Unenrol from ${e.course.name}?`}
                      confirmLabel="Unenrol"
                      destructive
                      trigger={
                        <Button size="icon-sm" variant="ghost" aria-label="Unenrol">
                          <Trash2 className="size-4" />
                        </Button>
                      }
                      onConfirm={() => unenrol.mutateAsync(e.id).then(() => toast.success("Unenrolled")).catch((err: unknown) => toast.error(errorMessage(err)))}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : enrolments.isError ? null : (
        <EmptyState icon={BookOpen} title="Not enrolled in any course" description="Courses are managed under Settings; enrol this contact from the picker above." />
      )}
    </div>
  );
}
