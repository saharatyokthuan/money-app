"use client";

import { useEffect, useState } from "react";
import { Pause, Pencil, Play, Trash2 } from "lucide-react";
import { AppShell } from "@/components/money/app-shell";
import { CategoryIcon } from "@/components/money/category-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError, type Category, type Kind, type RecurringRule, formatBaht, formatThaiMonth, todayInBangkok } from "@/lib/api";
import { cn } from "@/lib/utils";

const selectClass =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

function yearChoices(selected: string): number[] {
  const nowY = Number(todayInBangkok().slice(0, 4));
  const years = new Set<number>();
  for (let y = nowY - 10; y <= nowY + 5; y++) years.add(y);
  const extra = Number(selected);
  if (Number.isInteger(extra) && extra > 1900) years.add(extra);
  return [...years].sort((a, b) => a - b);
}

function MonthPicker({
  id,
  value,
  onChange,
  optional,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  optional?: boolean;
}) {
  const valid = /^\d{4}-\d{2}$/.test(value);
  const month = valid ? value.slice(5, 7) : "";
  const year = valid ? value.slice(0, 4) : "";

  function setMonth(nextMonth: string) {
    if (!nextMonth) {
      onChange("");
      return;
    }
    onChange(`${year || todayInBangkok().slice(0, 4)}-${nextMonth}`);
  }

  function setYear(nextYear: string) {
    if (!month || !nextYear) return;
    onChange(`${nextYear}-${month}`);
  }

  return (
    <div className="grid grid-cols-2 gap-2">
      <select id={id} className={selectClass} value={month} onChange={(e) => setMonth(e.target.value)} aria-label="เดือน">
        {optional && <option value="">ไม่กำหนด</option>}
        {TH_MONTHS.map((name, i) => (
          <option key={name} value={String(i + 1).padStart(2, "0")}>
            {name}
          </option>
        ))}
      </select>
      <select
        id={`${id}-year`}
        className={selectClass}
        value={year}
        disabled={!month}
        onChange={(e) => setYear(e.target.value)}
        aria-label="ปี พ.ศ."
      >
        {!month && <option value="">ปี</option>}
        {yearChoices(year).map((y) => (
          <option key={y} value={String(y)}>
            {y + 543}
          </option>
        ))}
      </select>
    </div>
  );
}

function emptyDraft() {
  return {
    kind: "expense" as Kind,
    amount: "",
    category: "",
    note: "",
    dayOfMonth: "1",
    startMonth: todayInBangkok().slice(0, 7),
    endMonth: "",
  };
}

function RecurringView() {
  const [rules, setRules] = useState<RecurringRule[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const pool = categories.filter((c) => c.kind === draft.kind);

  async function reload() {
    const [nextRules, cats] = await Promise.all([api<RecurringRule[]>("/api/recurring"), api<Category[]>("/api/categories")]);
    setRules(nextRules);
    setCategories(cats);
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [nextRules, cats] = await Promise.all([api<RecurringRule[]>("/api/recurring"), api<Category[]>("/api/categories")]);
        if (!alive) return;
        setRules(nextRules);
        setCategories(cats);
      } catch (e) {
        if (alive) setError(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  function setKind(kind: Kind) {
    setDraft((d) => {
      const still = categories.some((c) => c.id === d.category && c.kind === kind);
      return { ...d, kind, category: still ? d.category : "" };
    });
  }

  function startEdit(rule: RecurringRule) {
    setEditingId(rule.id);
    setDraft({
      kind: rule.kind,
      amount: String(rule.amount),
      category: rule.categoryId ?? "",
      note: rule.note,
      dayOfMonth: String(rule.dayOfMonth),
      startMonth: rule.startMonth,
      endMonth: rule.endMonth ?? "",
    });
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(emptyDraft());
    setError("");
  }

  async function save() {
    setError("");
    const amount = Number(draft.amount);
    const day = Number(draft.dayOfMonth);
    if (!draft.note.trim()) return setError("ใส่ชื่อรายการ เช่น เงินเดือน หรือ ค่าเช่า");
    if (!Number.isFinite(amount) || amount <= 0) return setError("ใส่จำนวนเงินมากกว่า 0");
    if (!Number.isInteger(day) || day < 1 || day > 31) return setError("วันที่ต้องอยู่ระหว่าง 1 ถึง 31");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(draft.startMonth)) return setError("เลือกเดือนเริ่ม");
    if (draft.endMonth && draft.endMonth < draft.startMonth) return setError("เดือนสิ้นสุดต้องไม่ก่อนเดือนเริ่ม");

    const body = {
      kind: draft.kind,
      amount,
      category: draft.category || null,
      note: draft.note.trim(),
      dayOfMonth: day,
      startMonth: draft.startMonth,
      endMonth: draft.endMonth || null,
    };
    setSaving(true);
    try {
      if (editingId) {
        await api(`/api/recurring/${encodeURIComponent(editingId)}`, { method: "PATCH", body });
      } else {
        await api("/api/recurring", { method: "POST", body });
      }
      cancelEdit();
      await reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(rule: RecurringRule) {
    setError("");
    try {
      await api(`/api/recurring/${encodeURIComponent(rule.id)}`, { method: "PATCH", body: { active: !rule.active } });
      await reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "เปลี่ยนสถานะไม่สำเร็จ");
    }
  }

  async function remove(rule: RecurringRule) {
    if (!window.confirm(`ลบ "${rule.note || "รายการประจำ"}"? รายการที่สร้างไปแล้วจะยังอยู่ในหน้าจด`)) return;
    setError("");
    try {
      await api(`/api/recurring/${encodeURIComponent(rule.id)}`, { method: "DELETE" });
      if (editingId === rule.id) cancelEdit();
      await reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ลบไม่สำเร็จ");
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold">รายการประจำ</h1>
        <p className="mt-1 text-sm text-muted-foreground">เงินเดือน ค่าเช่า และรายการที่เกิดทุกเดือน ระบบจะจดให้เอง</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{editingId ? "แก้รายการประจำ" : "เพิ่มรายการประจำ"}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={draft.kind === "expense" ? "default" : "outline"} onClick={() => setKind("expense")}>
              รายจ่าย
            </Button>
            <Button type="button" variant={draft.kind === "income" ? "default" : "outline"} onClick={() => setKind("income")}>
              รายรับ
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rec-note">ชื่อรายการ</Label>
            <Input
              id="rec-note"
              value={draft.note}
              placeholder={draft.kind === "income" ? "เงินเดือน" : "ค่าเช่า"}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rec-amount">จำนวนต่อเดือน (บาท)</Label>
              <Input
                id="rec-amount"
                inputMode="decimal"
                value={draft.amount}
                placeholder="เช่น 8500"
                onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-day">ทุกวันที่</Label>
              <Input
                id="rec-day"
                inputMode="numeric"
                min={1}
                max={31}
                value={draft.dayOfMonth}
                onChange={(e) => setDraft({ ...draft, dayOfMonth: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rec-category">หมวด</Label>
            <select
              id="rec-category"
              className={selectClass}
              value={draft.category}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
            >
              <option value="">ไม่ระบุหมวด</option>
              {pool.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="rec-start">เดือนเริ่ม</Label>
              <MonthPicker id="rec-start" value={draft.startMonth} onChange={(startMonth) => setDraft({ ...draft, startMonth })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rec-end">เดือนสิ้นสุด</Label>
              <MonthPicker id="rec-end" optional value={draft.endMonth} onChange={(endMonth) => setDraft({ ...draft, endMonth })} />
            </div>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={save} disabled={saving}>
              {saving ? "กำลังบันทึก…" : editingId ? "บันทึกการแก้ไข" : "เพิ่มรายการประจำ"}
            </Button>
            {editingId && (
              <Button variant="outline" onClick={cancelEdit} disabled={saving}>
                ยกเลิก
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            ถ้าเดือนเริ่มเป็นอดีต ระบบจะเติมย้อนหลังให้ทันที ไม่เกิน 36 เดือนต่อครั้ง วันที่ 31 จะเป็นวันสุดท้ายของเดือนที่สั้นกว่า
            การแก้หรือหยุดกฎไม่ลบรายการที่จดไปแล้ว
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>กฎที่ตั้งไว้</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {rules === null ? (
            <p className="text-sm text-muted-foreground">{error || "กำลังโหลด…"}</p>
          ) : rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">ยังไม่มีรายการประจำ ลองเพิ่มเงินเดือนหรือค่าเช่าด้านบน</p>
          ) : (
            rules.map((rule) => (
              <article
                key={rule.id}
                className={cn("rounded-xl border border-border p-3", !rule.active && "opacity-70")}
              >
                <div className="flex items-start gap-2">
                  <CategoryIcon name={rule.categoryIcon} className="mt-0.5 size-4 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <h2 className="truncate font-medium">{rule.note || "ไม่มีชื่อ"}</h2>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 text-[11px] leading-5 font-semibold",
                          rule.active ? "bg-surface-alt text-ink" : "bg-muted text-muted-foreground",
                        )}
                      >
                        {rule.active ? "ใช้งาน" : "หยุดอยู่"}
                      </span>
                    </div>
                    <p className="text-sm tabular-nums">
                      <span className={rule.kind === "income" ? "text-brand" : undefined}>
                        {rule.kind === "income" ? "+" : ""}
                        {formatBaht(rule.amountSatang)} บาท
                      </span>
                      <span className="text-muted-foreground"> · ทุกวันที่ {rule.dayOfMonth}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {rule.kind === "income" ? "รายรับ" : "รายจ่าย"}
                      {" · "}
                      {rule.categoryName ?? "ไม่มีหมวด"}
                      {" · เริ่ม "}
                      {formatThaiMonth(rule.startMonth)}
                      {rule.endMonth ? ` ถึง ${formatThaiMonth(rule.endMonth)}` : " · ไม่มีกำหนด"}
                    </p>
                    {rule.lastGeneratedMonth && (
                      <p className="text-xs text-muted-foreground">สร้างถึง {formatThaiMonth(rule.lastGeneratedMonth)}</p>
                    )}
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  <Button variant="outline" size="sm" onClick={() => startEdit(rule)}>
                    <Pencil /> แก้ไข
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => toggle(rule)}>
                    {rule.active ? <Pause /> : <Play />} {rule.active ? "หยุด" : "เปิดใช้"}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => remove(rule)}>
                    <Trash2 /> ลบ
                  </Button>
                </div>
              </article>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <AppShell>
      <RecurringView />
    </AppShell>
  );
}
