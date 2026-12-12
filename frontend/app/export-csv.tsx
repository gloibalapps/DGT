import React, { useMemo, useState } from "react";
import { View, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { api } from "@/src/api";
import { AppText, Card, IconButton, PrimaryButton, Select, Field, useToast } from "@/src/ui";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function options(us: boolean) {
  const t = new Date();
  const lastYear = new Date(t.getFullYear() - 1, t.getMonth(), t.getDate());
  const qStart = new Date(t.getFullYear(), Math.floor(t.getMonth() / 3) * 3, 1);
  const lastQ = new Date(qStart.getTime() - 864e5);
  const yearWord = us ? "tax year" : "financial year";
  const qWord = us ? "quarter" : "BAS quarter";
  return [
    { key: "fy_this", label: `This ${yearWord}`, period: "fy", ref: iso(t) },
    { key: "fy_last", label: `Last ${yearWord}`, period: "fy", ref: iso(lastYear) },
    { key: "q_this", label: `This ${qWord}`, period: "quarter", ref: iso(t) },
    { key: "q_last", label: `Last ${qWord}`, period: "quarter", ref: iso(lastQ) },
  ];
}

export default function ExportCsv() {
  const { colors } = useTheme();
  const { profile } = useStore();
  const { show } = useToast();
  const router = useRouter();
  const us = profile?.country === "US";
  const opts = useMemo(() => options(us), [us]);
  const [key, setKey] = useState(opts[0].key);
  const [busy, setBusy] = useState(false);

  const make = async () => {
    const o = opts.find((x) => x.key === key)!;
    setBusy(true);
    try {
      const url = await api.exportUrl(o.period, o.ref);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const csv = await res.text();
      const uri = `${FileSystem.cacheDirectory}gigtax_${o.key}.csv`;
      await FileSystem.writeAsStringAsync(uri, csv);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: "text/csv", UTI: "public.comma-separated-values-text", dialogTitle: "Export CSV" });
      } else {
        show("Sharing isn't available on this device", "error");
      }
    } catch (e: any) {
      show(`Couldn't export the CSV${e?.message ? ` (${e.message})` : ""}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.bg }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 }}>
          <IconButton icon="close" testID="csv-close" onPress={() => router.back()} />
          <AppText variant="h2">Export CSV</AppText>
          <View style={{ width: 34 }} />
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        <Card style={{ marginBottom: 16 }}>
          <Field label="Period">
            <Select testID="csv-period" title="Period" value={key} onChange={setKey} options={opts.map((o) => ({ key: o.key, label: o.label }))} />
          </Field>
          <AppText variant="body" color={colors.dim} style={{ lineHeight: 21 }}>
            A spreadsheet file (CSV) of every income, expense and trip for the period, with a summary{us ? "" : " and BAS/GST"} at the bottom. Opens in Excel or Google Sheets. Send it by email or save it to Drive.
          </AppText>
        </Card>
        <PrimaryButton testID="csv-make" icon="share-outline" label={busy ? "Exporting…" : "Export & share CSV"} onPress={make} disabled={busy} />
      </ScrollView>
    </View>
  );
}
