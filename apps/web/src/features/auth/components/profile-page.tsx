"use client";

import { displayName, initials, useMe } from "@/features/auth/hooks";
import { formatDateTime } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { PageHeader } from "@/components/page-header";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ChangePasswordForm } from "./change-password-form";
import { SessionsList } from "./sessions-list";

export function ProfilePage() {
  const { data: me } = useMe();
  return (
    <div className="space-y-6">
      <PageHeader title="Profile" description="Your account, password and active sessions." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Account</CardTitle>
            <CardDescription>Ask an admin to change your name, email or role.</CardDescription>
          </CardHeader>
          <CardContent>
            {me ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <Avatar className="size-12">
                    <AvatarFallback>{initials(me)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{displayName(me)}</p>
                    <p className="truncate text-sm text-muted-foreground">{me.email}</p>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Role</dt>
                    <dd className="mt-0.5"><Badge variant="secondary" className="capitalize">{me.role}</Badge></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Phone</dt>
                    <dd className="mt-0.5">{formatPhone(me.phoneE164)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Last login</dt>
                    <dd className="mt-0.5">{formatDateTime(me.lastLoginAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Member since</dt>
                    <dd className="mt-0.5">{formatDateTime(me.createdAt)}</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-20 w-full" />
              </div>
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Change password</CardTitle>
            <CardDescription>Changing your password signs out your other sessions.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChangePasswordForm />
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Sessions</CardTitle>
          <CardDescription>Devices currently signed in to your account.</CardDescription>
        </CardHeader>
        <CardContent>
          <SessionsList />
        </CardContent>
      </Card>
    </div>
  );
}
