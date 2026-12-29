// src/components/PhotoProviderWrapper.tsx
"use client";

import { PhotoProvider } from "react-photo-view";
import "react-photo-view/dist/react-photo-view.css";
import { ReactNode } from "react";

export function PhotoProviderWrapper({ children }: { children: ReactNode }) {
  return <PhotoProvider>{children}</PhotoProvider>;
}
