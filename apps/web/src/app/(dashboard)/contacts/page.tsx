import type { Metadata } from "next";
import { Suspense } from "react";
import { ContactsPage } from "@/features/contacts/components/contacts-page";

export const metadata: Metadata = { title: "Contacts" };

export default function Page() {
  return (
    <Suspense>
      <ContactsPage />
    </Suspense>
  );
}
