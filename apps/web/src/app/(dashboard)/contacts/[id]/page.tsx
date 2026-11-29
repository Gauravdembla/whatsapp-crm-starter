import type { Metadata } from "next";
import { Suspense } from "react";
import { ContactDetailPage } from "@/features/contacts/components/detail/contact-detail-page";

export const metadata: Metadata = { title: "Contact" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <ContactDetailPage id={id} />
    </Suspense>
  );
}
