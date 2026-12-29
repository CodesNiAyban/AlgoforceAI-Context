"use client";

import React from "react";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonArray | JsonObject;
export type JsonArray = JsonValue[];
export interface JsonObject {
  [k: string]: JsonValue;
}

/* ───────────────── helpers ───────────────── */
const isPrim = (v: JsonValue): v is JsonPrimitive =>
  v === null || ["string", "number", "boolean"].includes(typeof v);

const isObjArr = (v: JsonValue): v is JsonObject[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every((e) => typeof e === "object" && !Array.isArray(e));

const rowBg = (r: JsonObject) => {
  const p = typeof r.positions === "number" ? r.positions : undefined;
  return p === 1
    ? "bg-green-900/30"
    : p === 0
    ? "bg-muted/40"
    : [2, 3, 4].includes(p ?? -1)
    ? "bg-amber-900/30"
    : "";
};

const fg = (col: string, val: JsonValue, row: JsonObject) => {
  if (["zscore", "dollar_pnl"].includes(col) && typeof val === "number")
    return val >= 0 ? "text-green-500" : "text-red-500";
  if (col === "diff" && typeof val === "number" && val !== 0)
    return "text-red-500 font-semibold";
  if (
    ["redisQty", "binanceQty"].includes(col) &&
    typeof row.diff === "number" &&
    row.diff !== 0
  )
    return "text-red-500 font-semibold";
  return "";
};

/* ────────────────── recursive render ────────────────── */
const render = (v: JsonValue, lvl: number) => {
  if (isPrim(v)) return String(v);
  if (isObjArr(v) || (v && typeof v === "object")) {
    return (
      <div className="relative w-full overflow-x-auto">
        <JsonTable
          data={v}
          level={lvl + 1}
          className="!m-0 !p-0 !shadow-none"
        />
      </div>
    );
  }
  return JSON.stringify(v);
};

interface Props {
  data: JsonValue;
  className?: string;
  level?: number;
}

export default function JsonTable({
  data,
  className = "",
  level = 0,
}: Props) {
  const isArrayOfObjects = isObjArr(data);

  // ─ Detect if ANY cell in *this* table would recurse to another <JsonTable> ─
  const hasChildTables = isArrayOfObjects
    ? data.some((row) =>
        Object.values(row).some(
          (v) => isObjArr(v) || (v !== null && typeof v === "object")
        )
      )
    : data && typeof data === "object"
    ? Object.values(data).some(
        (v) => isObjArr(v) || (v !== null && typeof v === "object")
      )
    : false;

  // ─ Is this the *bottom‑most* nested table? ─
  const isMostNested = level > 0 && !hasChildTables;

  // ─ Choose table classes & style ─
  const tableClass = isMostNested
    ? "w-full max-w-full table-fixed text-xs whitespace-normal"
    : level === 0
    ? "w-auto table-auto text-xs whitespace-normal"
    : "w-auto table-auto text-xs whitespace-normal";
  const tableStyle = isMostNested
    ? { tableLayout: "fixed" as const }
    : undefined;

  if (isArrayOfObjects) {
    const colNames = Array.from(new Set(data.flatMap(Object.keys)));
    return (
      <div
        className={`border-border bg-card relative overflow-x-auto rounded-md border shadow-sm ${className}`}
      >
        <table className={tableClass} style={tableStyle}>
          <thead>
            <tr className="bg-muted">
              {colNames.map((c) => (
                <th
                  key={c}
                  className={`px-2 py-1 text-left align-top capitalize ${
                    isMostNested ? "min-w-0" : ""
                  }`}
                >
                  {c.replace(/_/g, " ")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((row, r) => (
              <tr key={r} className={`odd:bg-muted/25 ${rowBg(row)}`}>
                {colNames.map((c) => (
                  <td
                    key={c}
                    className={`px-2 py-1 align-top ${
                      isMostNested ? "min-w-0" : ""
                    } ${fg(c, row[c], row as JsonObject)}`}
                  >
                    {render(row[c], level)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as JsonObject;
    const keys = Object.keys(obj).filter(
      (k) =>
        !(
          typeof obj[k] === "object" &&
          obj[k] &&
          !Array.isArray(obj[k]) &&
          Object.keys(obj[k] as object).length === 0
        )
    );
    const maxKeyLength = Math.max(...keys.map((k) => k.length), 0);

    return (
      <div
        className={`border-border bg-card relative overflow-x-auto rounded-md border shadow-sm ${className}`}
      >
        <table className={tableClass} style={tableStyle}>
          <tbody>
            {keys.map((k) => (
              <tr key={k} className="odd:bg-muted/25">
                <th
                  className={`bg-muted px-2 py-1 text-left ${
                    isMostNested ? "min-w-0" : ""
                  }`}
                  style={{ width: `${maxKeyLength + 4}ch` }}
                >
                  {k}
                </th>
                <td
                  className={`px-2 py-1 align-top ${
                    isMostNested ? "min-w-0" : ""
                  }`}
                >
                  {render(obj[k], level)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <pre
      className={`bg-muted max-h-[60vh] overflow-x-auto rounded-md p-4 text-xs whitespace-pre-wrap shadow-inner ${className}`}
    >
      {JSON.stringify(data, null, 2)}
    </pre>
  );
}
