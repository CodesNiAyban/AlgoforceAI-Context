import React from "react";
import "@/app/globals.css";
export const Loader: React.FC<{ size?: number; color?: string }> = ({
  size = 32,
  color = "#3182ce",
}) => (
  <div
    className="loader"
    style={{
      width: size,
      height: size,
      borderTopColor: color,
      borderWidth: Math.max(2, size / 8),
    }}
  />
);
