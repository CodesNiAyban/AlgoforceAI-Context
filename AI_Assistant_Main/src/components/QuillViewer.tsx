// components/QuillViewer.tsx
"use client";

import { useEffect, useRef } from "react";
import { useQuill } from "react-quilljs";
import "quill/dist/quill.bubble.css"; 

interface QuillViewerProps {
    value: string;
    className?: string;
}

export default function QuillViewer({ value, className }: QuillViewerProps) {
    // 2️⃣ Init a bubble‐themed, read‐only Quill
    const { quill, quillRef } = useQuill({
        theme: "bubble",
        readOnly: true,
        modules: { toolbar: false },
    });
    const inited = useRef(false);
    useEffect(() => {
        if (quill && !inited.current) {
            quill.clipboard.dangerouslyPasteHTML(value);
            quill.disable();
            inited.current = true;
        }
    }, [quill, value]);

    return (
        <div
            ref={quillRef}
            className={`prose dark:prose-invert max-w-none  ${className ?? ""}`}
        />
    );
}
