"use client";
import React, { HTMLAttributes, JSX } from "react"; // ← React types in scope

/* ------------------------------------------------------------------
   Public props
------------------------------------------------------------------ */
export interface ToolResultRendererProps
  extends HTMLAttributes<HTMLDivElement> {
  /** Parsed JSON coming from the assistant */
  data: unknown;
  title?: string;
}

/* ------------------------------------------------------------------
   Shared helpers (colour, labels, formatting)
------------------------------------------------------------------ */
const colourHex = {
  green: "#67c587",
  red: "#ea7676",
  black: "#000000",
} as const;

const COL_ORDER = [
  "pair",
  "positions",
  "quantity_P1",
  "quantity_P2",
  "pos_size",
  "dollar_pnl",
  "TP",
  "SL",
  "zscore",
  "entry_zscore",
  "exit_zscore",
] as const;

const COL_LABEL: Record<string, string> = {
  pair: "Pair",
  positions: "Position",
  quantity_P1: "Quantity P1",
  quantity_P2: "Quantity P2",
  pos_size: "Pos Size",
  dollar_pnl: "PnL $",
  TP: "TP %",
  SL: "SL %",
  zscore: "Zscore",
  entry_zscore: "Entry Z",
  exit_zscore: "Exit Z",
};

function styleFromColour(
  colour?: "green" | "red" | "black",
): React.CSSProperties | undefined {
  return colour ? { color: colourHex[colour] } : undefined;
}

function fmt(v: unknown): string {
  if (typeof v === "number")
    return Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
  return String(v);
}

/* ------------------------------------------------------------------
   Dashboard-payload type guards
------------------------------------------------------------------ */
type RowColour = "green" | "red" | "black";

interface Row {
  pair: string;
  positions: number;
  pnl_color?: RowColour;
  z_color?: RowColour;
  [column: string]: unknown;
}

interface DashboardPayload {
  account: string;
  row_data: Row[];
  label_data: Record<string, unknown>;
}

function isDashboardPayload(d: unknown): d is DashboardPayload {
  return (
    typeof d === "object" &&
    d !== null &&
    "row_data" in d &&
    Array.isArray((d as Record<string, unknown>).row_data)
  );
}

/* ------------------------------------------------------------------
   Dashboard-specific renderer
------------------------------------------------------------------ */
function DashboardView({ payload }: { payload: DashboardPayload }) {
  const extraCols = Array.from(
    new Set(payload.row_data.flatMap((r) => Object.keys(r))),
  ).filter(
    (k) =>
      !COL_ORDER.includes(k as (typeof COL_ORDER)[number]) &&
      !k.endsWith("_color"),
  );
  const columns = [...COL_ORDER, ...extraCols];

  const group = (pos: number) =>
    payload.row_data.filter((r) => r.positions === pos);
  const open = group(1);
  const closed = group(0);
  const black = payload.row_data.filter((r) => [2, 3, 4].includes(r.positions));

  const renderRows = (rows: Row[], section?: string) =>
    rows.length > 0 && (
      <>
        {section && (
          <tr>
            <td
              colSpan={columns.length}
              className="bg-gray-100 px-2 py-1 text-left text-xs font-semibold"
            >
              {section}
            </td>
          </tr>
        )}
        {rows.map((row, idx) => {
          const rowStyle = [2, 3, 4].includes(row.positions)
            ? "bg-black text-white font-bold"
            : undefined;
          return (
            <tr key={idx} className={rowStyle}>
              {columns.map((col) => (
                <td
                  key={col}
                  className="border px-2 py-1 text-xs break-all"
                  style={
                    col === "dollar_pnl"
                      ? styleFromColour(row.pnl_color)
                      : col === "zscore"
                        ? styleFromColour(row.z_color)
                        : undefined
                  }
                >
                  {fmt(row[col])}
                </td>
              ))}
            </tr>
          );
        })}
      </>
    );

  return (
    <>
      {/* ---- PAIR TABLE ---- */}
      <table className="mb-4 w-full border-collapse border">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c}
                className="border bg-gray-50 px-2 py-1 text-xs font-bold"
              >
                {COL_LABEL[c] ?? c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {renderRows(open, "Open positions")}
          {renderRows(closed, "Closed positions")}
          {renderRows(black, "Blacked positions")}
        </tbody>
      </table>

      {/* ---- BALANCE CARD ---- */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        {Object.entries(payload.label_data).map(([k, v]) => (
          <div key={k}>
            <strong>{k.replaceAll("_", " ")}:</strong> {fmt(v)}
          </div>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------
   Generic key-value fallback
------------------------------------------------------------------ */
function KeyValueTable({ obj }: { obj: Record<string, unknown> }) {
  return (
    <table className="w-full border-collapse border text-xs">
      <tbody>
        {Object.entries(obj).map(([k, v]) => (
          <tr key={k}>
            <td className="border px-2 py-1 font-bold">{k}</td>
            <td className="border px-2 py-1 break-all">
              {typeof v === "object" ? JSON.stringify(v, null, 2) : String(v)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ------------------------------------------------------------------
   Main export
------------------------------------------------------------------ */
export default function ToolResultRenderer({
  data,
  title,
  ...divProps
}: ToolResultRendererProps) {
  if (!data) return null;

  let view: JSX.Element;
  if (isDashboardPayload(data)) {
    view = <DashboardView payload={data} />;
  } else if (typeof data === "object" && data !== null) {
    view = <KeyValueTable obj={data as Record<string, unknown>} />;
  } else {
    return null;
  }

  return (
    <div {...divProps}>
      {title && <h3 className="mb-2 text-sm font-semibold">{title}</h3>}
      {view}
    </div>
  );
}
