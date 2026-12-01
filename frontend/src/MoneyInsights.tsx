import React, { useCallback, useState } from "react";
import { RefreshControl } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { api } from "@/src/api";
import { Spinner, Select, ListCard, ListRow, fmtMoney } from "@/src/ui";

type Period = "day" | "week" | "quarter" | "year";
const PERIODS: { key: Period; label: string }[] = [
  { key: "day", label: "Daily" },
  { key: "week", label: "Weekly" },
  { key: "quarter", label: "Quarterly" },
  { key: "year", label: "Financial Year" },
];

function ExpandRow({ label, value, valueColor, open, onPress, testID }:
  { label: string; value?: string; valueColor?: string; open: boolean; onPress: () => void; testID?: string }) {
  return <ListRow testID={testID} label={label} value={value} valueColor={valueColor} strong onPress={onPress}
    trailingIcon={open ? "chevron-up" : "chevron-down"} />;
}

/** Performance, cash-flow and tax-position cards (moved from the Log tab). */
export function MoneyInsights() {
  const { colors } = useTheme();
  const { version } = useStore();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [period, setPeriod] = useState<Period>("week");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const toggle = (k: string) => setOpenKey((cur) => (cur === k ? null : k));

  const load = useCallback(async (p: Period) => {
    try { setData(await api.money(p, new Date().toLocaleDateString("en-CA"))); } catch { /* keep previous */ }
  }, []);
  useFocusEffect(useCallback(() => { load(period); }, [load, period, version]));

  if (!data) return <Spinner />;
  const symbol = data.symbol || "$";
  const unit = data.distance_unit || "km";
  const mn = data.money_now;
  const perf = data.performance;
  const tp = data.tax_position;
  const ded = data.deductions;
  const periodLabel = PERIODS.find((p) => p.key === period)?.label || "";
  const perHr = (v: number | null | undefined) => (v != null ? `${symbol}${v}` : "—");
  const behind = tp.status === "behind";

  return (
    <>
      <Select testID="insights-period" title="Period" value={period} onChange={(k) => setPeriod(k as Period)}
        options={PERIODS} style={{ marginBottom: 16 }} />
      <ListCard>
        <ListRow testID="money-insights" icon="analytics-outline" label="Driving insights"
          sub="Best & worst days, platforms, times & trend" onPress={() => router.push("/insights" as any)} />
      </ListCard>

      {/* Performance — one row, expands inline */}
      <ListCard label="Performance">
        <ExpandRow testID="detail-performance" label="Real earnings per hour" value={perHr(perf.real_per_hour)}
          open={openKey === "performance"} onPress={() => toggle("performance")} />
        {openKey === "performance" ? <ListRow label="Gross / hour" value={perHr(perf.gross_per_hour)} /> : null}
        {openKey === "performance" ? <ListRow label="Real / active hour" value={perHr(perf.real_active_per_hour)} /> : null}
        {openKey === "performance" ? <ListRow label="Utilisation" value={perf.utilisation != null ? `${perf.utilisation}%` : "—"} /> : null}
        {openKey === "performance" ? <ListRow label={`${unit} driven`} value={perf.km ? String(perf.km) : "—"} /> : null}
        {openKey === "performance" ? <ListRow label={`Earned / ${unit}`} value={perHr(perf.per_km)} /> : null}
        {openKey === "performance" ? <ListRow label={`Cost / ${unit}`} value={perHr(perf.cost_per_km)} /> : null}
        {openKey === "performance" ? <ListRow label={`Profit / ${unit}`} value={perHr(perf.profit_per_km)} /> : null}
        {openKey === "performance" && perf.by_platform
          ? perf.by_platform.filter((p: any) => p.active_hours > 0 || p.income > 0).map((p: any) => (
            <ListRow key={p.platform} label={p.platform}
              sub={`${p.active_hours > 0 ? `${p.active_hours}h active` : "no active hours"} · ${symbol}${p.income} earned`}
              value={p.per_active_hour != null ? `${symbol}${p.per_active_hour}/hr` : undefined} />
          )) : null}
        {openKey === "performance" && perf.hours === 0
          ? <ListRow label="Log hours to unlock your real $/hour" sub="Use “Log hours” on the Log tab." /> : null}
        {openKey === "performance" && data.trend_pct != null
          ? <ListRow label={`vs last ${period === "year" ? "FY" : period}`}
              value={`${data.trend_pct >= 0 ? "+" : "−"}${Math.abs(data.trend_pct)}%`}
              valueColor={data.trend_pct >= 0 ? colors.profit : colors.loss} /> : null}
      </ListCard>

      {/* Where your money went */}
      {data.where.length > 0 ? (
        <ListCard label="Where your money went">
          <ExpandRow testID="detail-where" label={`Earned ${periodLabel.toLowerCase()}`} value={fmtMoney(mn.gross, symbol)}
            open={openKey === "where"} onPress={() => toggle("where")} />
          {openKey === "where" ? data.where.map((w: any) => (
            <ListRow key={w.label} label={w.label} value={fmtMoney(-w.amount, symbol)} />
          )) : null}
          {openKey === "where" ? <ListRow label="Money you kept" value={fmtMoney(mn.take_home, symbol)} strong
            valueColor={mn.take_home < 0 ? colors.loss : colors.profit} /> : null}
        </ListCard>
      ) : null}

      {/* Tax & insights */}
      <ListCard label="Tax & insights">
        <ExpandRow testID="detail-tax" label="Tax position"
          value={`${behind ? "Behind" : "Ahead"} ${fmtMoney(Math.abs(tp.position), symbol)}`}
          valueColor={behind ? colors.loss : colors.profit}
          open={openKey === "tax"} onPress={() => toggle("tax")} />
        {openKey === "tax" ? <ListRow label="Estimated tax owed" sub={`Year to date · ${tp.tax_year_label}`} value={fmtMoney(tp.owed_ytd, symbol)} /> : null}
        {openKey === "tax" ? <ListRow label="You've set aside" value={fmtMoney(tp.set_aside, symbol)} /> : null}
        {openKey === "tax" ? <ListRow testID="tax-update-setaside" label="Update tax set aside"
          sub={`Set aside about ${tp.recommend_rate}% of profit. Estimate only — not tax advice.`}
          onPress={() => router.push("/tax-saved" as any)} /> : null}
        <ExpandRow testID="detail-deductions" label="Deductions tracked" value={fmtMoney(ded.total, symbol)}
          open={openKey === "deductions"} onPress={() => toggle("deductions")} />
        {openKey === "deductions" ? ded.breakdown.map((b: any) => (
          <ListRow key={b.label} label={b.label} value={fmtMoney(b.amount, symbol)} />
        )) : null}
        {openKey === "deductions" && ded.estimated_tax_impact > 0
          ? <ListRow label="Estimated tax impact" sub="Estimate of tax these deductions may save" value={`≈ ${fmtMoney(ded.estimated_tax_impact, symbol)}`} /> : null}
      </ListCard>

    </>
  );
}
