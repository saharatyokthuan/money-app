"use client";

import { useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ExportDocument } from "@/lib/api";
import { downloadExportXlsx } from "@/lib/export-xlsx";

async function fetchExport(): Promise<{ doc: ExportDocument; filename: string }> {
  const res = await fetch("/api/export", { credentials: "same-origin", cache: "no-store" });
  if (res.status === 401) throw new Error("กรุณาล็อกอิน");
  const text = await res.text();
  let data: { error?: string } = {};
  try {
    data = text ? (JSON.parse(text) as { error?: string }) : {};
  } catch {
    data = {};
  }
  if (!res.ok) throw new Error(data.error ?? "ส่งออกไม่สำเร็จ");
  const header = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(header);
  return { doc: data as ExportDocument, filename: match?.[1] ?? "money-export.json" };
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ExportButtons() {
  const [busy, setBusy] = useState<"json" | "xlsx" | null>(null);
  const [error, setError] = useState("");

  async function downloadJson() {
    setBusy("json");
    setError("");
    try {
      const { doc, filename } = await fetchExport();
      saveBlob(new Blob([`${JSON.stringify(doc, null, 2)}\n`], { type: "application/json;charset=utf-8" }), filename);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ส่งออกไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  async function downloadXlsx() {
    setBusy("xlsx");
    setError("");
    try {
      const { doc, filename } = await fetchExport();
      await downloadExportXlsx(doc, filename.replace(/\.json$/i, ".xlsx"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "ส่งออกไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={downloadJson} disabled={busy !== null}>
          <Download /> {busy === "json" ? "กำลังเตรียมไฟล์…" : "ดาวน์โหลด JSON"}
        </Button>
        <Button variant="outline" onClick={downloadXlsx} disabled={busy !== null}>
          <FileSpreadsheet /> {busy === "xlsx" ? "กำลังเตรียมไฟล์…" : "ดาวน์โหลด Excel"}
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
