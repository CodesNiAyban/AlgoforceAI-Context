// utils/attachments.ts
export type Attachment =
  | { type: "text"; text: string }
  | { type: "image" | "file"; url: string; name?: string; size?: number };

const ATT_RE = /!\[(?:file:([^\]]+)|image)\]\(([^)]+)\)/g;

export function extractMarkdownAttachments(text: string): Attachment[] {
  const parts: Attachment[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = ATT_RE.exec(text)) !== null) {
    if (m.index > lastIndex) {
      parts.push({ type: "text", text: text.slice(lastIndex, m.index) });
    }
    const [, fileName, url] = m;
    if (fileName) {
      parts.push({ type: "file", url, name: fileName });
    } else {
      parts.push({ type: "image", url });
    }
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ type: "text", text: text.slice(lastIndex) });
  }

  return parts;
}
