"use client";

import { useState } from "react";
import { ImageOff } from "lucide-react";

/**
 * The header image as WhatsApp will fetch it. A link the browser cannot open will fail at Meta too
 * (error 131053) for every recipient, so the preview says so before anything is sent.
 */
export function HeaderImage({ url }: { url: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (broken === url) {
    return (
      <div role="alert" className="flex w-full flex-col items-center gap-1 rounded-md bg-destructive/10 p-4 text-center text-xs text-destructive">
        <ImageOff className="size-6" aria-hidden />
        <span>This image link couldn&apos;t be opened, so WhatsApp won&apos;t be able to fetch it either. Check the link opens in a browser and is a direct link to the image.</span>
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="Header" onError={() => setBroken(url)} className="max-h-48 w-full rounded-md object-cover" />;
}
