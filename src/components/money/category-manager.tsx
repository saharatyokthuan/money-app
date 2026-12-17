"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CategoryIcon } from "@/components/money/category-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError, type Category, type Kind } from "@/lib/api";

const FALLBACK: Record<Kind, string> = { expense: "อื่นๆ", income: "รายรับอื่นๆ" };

export function CategoryManager() {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [kind, setKind] = useState<Kind>("expense");
  const [name, setName] = useState("");
  const [keywords, setKeywords] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftKeywords, setDraftKeywords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reload() {
    setCategories(await api<Category[]>("/api/categories"));
  }

  useEffect(() => {
    let alive = true;
    api<Category[]>("/api/categories")
      .then((rows) => {
        if (alive) setCategories(rows);
      })
      .catch((e) => {
        if (!alive) return;
        setCategories([]);
        setError(e instanceof ApiError ? e.message : "โหลดหมวดไม่สำเร็จ");
      });
    return () => {
      alive = false;
    };
  }, []);

  function startEdit(cat: Category) {
    setEditingId(cat.id);
    setDraftName(cat.name);
    setDraftKeywords(cat.keywords);
    setError("");
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!name.trim()) return setError("ใส่ชื่อหมวด");
    setBusy(true);
    try {
      const created = await api<Category>("/api/categories", { method: "POST", body: { name, kind, keywords } });
      setName("");
      setKeywords("");
      await reload();
      toast.success(`เพิ่มหมวด ${created.name} แล้ว เลือกได้ตอนแก้รายการ งบ และรายการประจำ`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "เพิ่มหมวดไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function save(cat: Category) {
    if (busy) return;
    setError("");
    if (!draftName.trim()) return setError("ใส่ชื่อหมวด");
    setBusy(true);
    try {
      await api(`/api/categories/${encodeURIComponent(cat.id)}`, {
        method: "PATCH",
        body: { name: draftName, keywords: draftKeywords },
      });
      setEditingId(null);
      await reload();
      toast.success("บันทึกหมวดแล้ว");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function remove(cat: Category) {
    const fallback = FALLBACK[cat.kind];
    if (!window.confirm(`ลบหมวด "${cat.name}"? รายการที่ใช้อยู่จะย้ายไปหมวด${fallback}`)) return;
    setError("");
    setBusy(true);
    try {
      const result = await api<{ reassigned: number; fallbackName: string }>(`/api/categories/${encodeURIComponent(cat.id)}`, {
        method: "DELETE",
      });
      if (editingId === cat.id) setEditingId(null);
      await reload();
      toast.success(result.reassigned > 0 ? `ลบแล้ว ย้าย ${result.reassigned} รายการไปหมวด${result.fallbackName}` : "ลบหมวดแล้ว");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ลบไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  function rows(group: Kind) {
    return (categories ?? []).filter((c) => c.kind === group);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>หมวด</CardTitle>
        <CardDescription>
          เพิ่มหมวดเอง แล้วแก้ชื่อหรือคำค้นที่ใช้เดาอัตโนมัติ หมวดที่สร้างเองลบได้ทันที
          หมวดเริ่มต้นลบได้เมื่อยังไม่มีรายการ งบ หรือรายการประจำ รายการจะย้ายไปหมวดอื่นๆ หรือรายรับอื่นๆ
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={add} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={kind === "expense" ? "default" : "outline"} onClick={() => setKind("expense")}>
              รายจ่าย
            </Button>
            <Button type="button" variant={kind === "income" ? "default" : "outline"} onClick={() => setKind("income")}>
              รายรับ
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-name">ชื่อหมวด</Label>
            <Input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น สัตว์เลี้ยง" maxLength={40} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-keywords">คำค้น</Label>
            <Input
              id="cat-keywords"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="ทราย,อาหารแมว"
            />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? "กำลังบันทึก…" : "เพิ่มหมวด"}
          </Button>
        </form>

        {error && <p className="text-sm text-destructive">{error}</p>}
        {categories === null ? (
          <p className="text-sm text-muted-foreground">กำลังโหลด…</p>
        ) : (
          <div className="space-y-4">
            {(["expense", "income"] as const).map((group) => (
              <section key={group} className="space-y-1">
                <h2 className="text-sm font-medium">{group === "expense" ? "รายจ่าย" : "รายรับ"}</h2>
                <ul className="divide-y">
                  {rows(group).map((cat) => {
                    const fallback = cat.name === FALLBACK[cat.kind];
                    const editing = editingId === cat.id;
                    return (
                      <li key={cat.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-start">
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
                            <CategoryIcon name={cat.icon} className="size-4" />
                          </span>
                          {editing ? (
                            <div className="grid min-w-0 flex-1 gap-2">
                              <Input
                                aria-label={`ชื่อหมวด ${cat.name}`}
                                value={draftName}
                                disabled={fallback}
                                onChange={(e) => setDraftName(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && save(cat)}
                              />
                              <Input
                                aria-label={`คำค้น ${cat.name}`}
                                value={draftKeywords}
                                placeholder="คำค้นคั่นด้วยจุลภาค"
                                onChange={(e) => setDraftKeywords(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && save(cat)}
                              />
                            </div>
                          ) : (
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">
                                {cat.name}
                                {fallback && <span className="ml-2 text-xs font-normal text-muted-foreground">หมวดสำรอง</span>}
                              </p>
                              <p className="truncate text-xs text-muted-foreground">{cat.keywords || "ไม่มีคำค้น"}</p>
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 gap-1 sm:pt-0.5">
                          {editing ? (
                            <>
                              <Button type="button" size="sm" disabled={busy} onClick={() => save(cat)}>
                                บันทึก
                              </Button>
                              <Button type="button" size="sm" variant="outline" onClick={() => setEditingId(null)}>
                                ยกเลิก
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button type="button" size="sm" variant="outline" onClick={() => startEdit(cat)}>
                                แก้
                              </Button>
                              {!fallback && (
                                <Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => remove(cat)}>
                                  ลบ
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
