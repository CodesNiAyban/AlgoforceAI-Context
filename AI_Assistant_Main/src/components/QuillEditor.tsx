// components/QuillEditor.tsx
"use client";

import { useEffect, useRef } from "react";
import { useQuill } from "react-quilljs";
import "quill/dist/quill.snow.css"; // ONLY snow

interface QuillEditorProps {
  value: string;
  onChange: (html: string) => void;
  className?: string;
}

export default function QuillEditor({
  value,
  onChange,
  className,
}: QuillEditorProps) {
  const { quill, quillRef } = useQuill({
    theme: "snow",
    modules: {
      // “Default” Snow toolbar configuration:
      toolbar: [
        [{ header: [1, 2, false] }],
        ["bold", "italic", "underline", "strike"],
        [{ list: "ordered" }, { list: "bullet" }],
        ["blockquote", "code-block"],
        ["link", "image", "video"],
      ],
    },
  });

  // initialize once
  const inited = useRef(false);
  useEffect(() => {
    if (quill && !inited.current) {
      quill.clipboard.dangerouslyPasteHTML(value);
      inited.current = true;
    }
  }, [quill, value]);

  // propagate changes
  useEffect(() => {
    if (!quill) return;
    const handler = () => onChange(quill.root.innerHTML);
    quill.on("text-change", handler);
    return () => {
      quill.off("text-change", handler);
    };
  }, [quill, onChange]);

  return (
    <div
      ref={quillRef}
      className={`max-h-[500px] overflow-y-auto ${className ?? ""}`}
    />
  );
}
