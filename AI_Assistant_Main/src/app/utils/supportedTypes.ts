// a list of all file MIME types we support for upload/previews
export const SUPPORTED_TYPES = [
  // Plain text & markup
  "text/plain",
  "text/markdown",
  "text/html",
  "text/csv",
  "text/tab-separated-values",

  // Microsoft Office (old + new)
  "application/msword", // .doc
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/vnd.ms-excel", // .xls
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
  "application/vnd.ms-powerpoint", // .ppt
  "application/vnd.openxmlformats-officedocument.presentationml.presentation", // .pptx
  "application/rtf", // .rtf

  // PDF
  "application/pdf",

  // Spreadsheets / data interchange
  "application/json",
  "application/xml",
  "text/xml",
  "application/x-yaml", // .yaml / .yml
  "application/toml", // .toml

  // Images
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/tiff",
  "image/svg+xml",
  "image/bmp",

  // Source code
  "application/javascript", // .js, .mjs
  "text/javascript",        // .js
  "text/typescript",        // .ts
  "application/typescript", // .ts (alt)
  "text/x-python",          // .py
  "text/x-java-source",     // .java
  "text/x-csrc",            // .c
  "text/x-c++src",          // .cpp, .cc
  "text/x-csharp",          // .cs
  "text/x-go",              // .go
  "text/x-ruby",            // .rb
  "text/x-php",             // .php
  "text/css",               // .css
  "text/x-scss",            // .scss
  "text/x-shellscript",     // .sh, .bash
  "text/x-perl",            // .pl
  "text/x-haskell",         // .hs
  "text/x-swift",           // .swift
  "text/x-kotlin",          // .kt
];
