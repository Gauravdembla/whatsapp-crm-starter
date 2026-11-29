import { ExternalLink, FileText, Image as ImageIcon, MessageSquareReply, Copy, PhoneCall, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { HeaderImage } from "./header-image";

export interface BubbleButton {
  type: string;
  text?: string | null;
}

export interface WhatsAppBubbleProps {
  headerFormat?: string | null;
  headerText?: string | null;
  /** Media link for IMAGE / VIDEO / DOCUMENT headers, when known. */
  headerMediaUrl?: string | null;
  body?: string | null;
  footer?: string | null;
  buttons?: BubbleButton[];
  timestamp?: string;
  className?: string;
}

const PLACEHOLDER = /(\{\{\s*[\w.]+\s*\}\})/g;

/** Minimal WhatsApp text formatting: *bold*, _italic_, ~strike~, ```mono```, plus highlighted {{placeholders}}. */
function renderInline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|```[^`]+```)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const pushPlain = (s: string, key: string) => {
    s.split(PLACEHOLDER).forEach((part, i) => {
      if (!part) return;
      if (PLACEHOLDER.test(part)) out.push(<span key={`${key}-${i}`} className="rounded bg-amber-200/70 px-0.5 font-mono text-[0.85em] text-amber-950 dark:bg-amber-400/30 dark:text-amber-100">{part}</span>);
      else out.push(<span key={`${key}-${i}`}>{part}</span>);
      PLACEHOLDER.lastIndex = 0;
    });
  };
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) pushPlain(text.slice(last, m.index), `p${last}`);
    const tok = m[0];
    const inner = tok.startsWith("```") ? tok.slice(3, -3) : tok.slice(1, -1);
    const key = `f${m.index}`;
    if (tok.startsWith("*")) out.push(<strong key={key}>{renderInline(inner)}</strong>);
    else if (tok.startsWith("_")) out.push(<em key={key}>{renderInline(inner)}</em>);
    else if (tok.startsWith("~")) out.push(<s key={key}>{renderInline(inner)}</s>);
    else out.push(<code key={key} className="font-mono text-[0.9em]">{inner}</code>);
    last = m.index + tok.length;
  }
  if (last < text.length) pushPlain(text.slice(last), `p${last}`);
  return out;
}

function MediaHeader({ format, url }: { format: string; url?: string | null }) {
  if (format === "IMAGE" && url) return <HeaderImage url={url} />;
  const Icon = format === "VIDEO" ? Video : format === "DOCUMENT" ? FileText : ImageIcon;
  return (
    <div className="flex h-28 w-full items-center justify-center rounded-md bg-black/5 text-muted-foreground dark:bg-white/10">
      <div className="flex flex-col items-center gap-1 text-xs">
        <Icon className="size-6" aria-hidden />
        <span className="capitalize">{format.toLowerCase()}{url ? "" : " header"}</span>
      </div>
    </div>
  );
}

function ButtonIcon({ type }: { type: string }) {
  const t = type.toUpperCase();
  const cls = "size-3.5";
  if (t === "URL") return <ExternalLink className={cls} aria-hidden />;
  if (t === "PHONE_NUMBER") return <PhoneCall className={cls} aria-hidden />;
  if (t === "COPY_CODE") return <Copy className={cls} aria-hidden />;
  return <MessageSquareReply className={cls} aria-hidden />;
}

/** Renders a template the way WhatsApp shows it: header, body, footer and buttons inside a chat bubble. */
export function WhatsAppBubble({ headerFormat, headerText, headerMediaUrl, body, footer, buttons = [], timestamp = "12:00", className }: WhatsAppBubbleProps) {
  const format = (headerFormat ?? "NONE").toUpperCase();
  const hasContent = Boolean(headerText || body || footer || format !== "NONE");
  return (
    <div className={cn("rounded-xl bg-[#e5ddd5] p-4 dark:bg-[#0b141a]", className)}>
      <div className="max-w-sm">
        <div className="rounded-lg rounded-tl-none bg-white p-1.5 text-sm text-neutral-900 shadow-sm dark:bg-[#202c33] dark:text-neutral-100">
          {format !== "NONE" && format !== "TEXT" ? <MediaHeader format={format} url={headerMediaUrl} /> : null}
          <div className="space-y-1.5 px-1.5 py-1">
            {format === "TEXT" && headerText ? <p className="font-semibold">{renderInline(headerText)}</p> : null}
            {body ? <p className="whitespace-pre-wrap break-words">{renderInline(body)}</p> : hasContent ? null : <p className="text-muted-foreground">No content</p>}
            {footer ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{footer}</p> : null}
            <p className="text-right text-[10px] leading-none text-neutral-400">{timestamp}</p>
          </div>
        </div>
        {buttons.length ? (
          <div className="mt-1 space-y-1">
            {buttons.map((b, i) => (
              <div key={i} className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-sm font-medium text-[#027eb5] shadow-sm dark:bg-[#202c33] dark:text-[#53bdeb]">
                <ButtonIcon type={b.type} />
                {b.text || b.type.replace(/_/g, " ").toLowerCase()}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
