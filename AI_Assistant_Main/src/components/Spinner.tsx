// components/Spinner.tsx
import React from "react";

export default function Spinner() {
  return (
    <div className="flex justify-center my-10">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-current border-t-transparent" />
    </div>
  );
}
