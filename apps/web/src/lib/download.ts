import { rawFetch } from "@/lib/api/client";

const filenameFrom = (res: Response, fallback: string) => {
  const cd = res.headers.get("content-disposition") ?? "";
  const m = /filename="?([^";]+)"?/.exec(cd);
  return m?.[1] ?? fallback;
};

/** Downloads an authenticated API file (CSV) through a blob URL — bearer tokens cannot ride on a plain `<a href>`. */
export async function downloadFile(path: string, fallbackName: string): Promise<string> {
  const res = await rawFetch(path, { headers: { accept: "text/csv, application/octet-stream, */*" } });
  const blob = await res.blob();
  const name = filenameFrom(res, fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}
