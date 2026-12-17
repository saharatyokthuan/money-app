"use client";

import dynamic from "next/dynamic";
import { CategoryManager } from "@/components/money/category-manager";
import { AppShell } from "@/components/money/app-shell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// ปุ่มดาวน์โหลด (และ SheetJS) โหลดเฉพาะบนเบราว์เซอร์ ไม่ให้เข้าบันเดิลของ Worker
const ExportButtons = dynamic(() => import("@/components/money/export-buttons").then((m) => m.ExportButtons), {
  ssr: false,
  loading: () => <p className="text-sm text-muted-foreground">กำลังโหลด…</p>,
});

function SettingsView() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">ตั้งค่า</h1>
      <CategoryManager />
      <Card>
        <CardHeader>
          <CardTitle>ส่งออกข้อมูล</CardTitle>
          <CardDescription>
            ดาวน์โหลดหมวด รายการ (รวมที่ลบแล้ว) งบ และรายการประจำทั้งหมด เป็นไฟล์สำรองก่อนย้ายข้อมูล ไฟล์ JSON
            เก็บจำนวนเป็นสตางค์ และอ้างหมวดทั้งชื่อและรหัส เพื่อนำเข้าอีกครั้งภายหลัง ไฟล์ Excel
            สร้างในเบราว์เซอร์และแสดงจำนวนเป็นบาททศนิยม 2 ตำแหน่ง รหัสผ่านไม่ถูกส่งออก
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ExportButtons />
        </CardContent>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <AppShell>
      <SettingsView />
    </AppShell>
  );
}
