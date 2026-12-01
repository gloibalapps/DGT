import React from "react";
import { View } from "react-native";
import { useTheme } from "@/src/theme";
import { PLATFORMS } from "@/src/config";
import { AppText, ListRow, Toggle } from "@/src/ui";
import { Pressable } from "react-native";

export type PlatformDetail = { engagement?: "platform" | "subcontract"; invoice_abn?: boolean };
export type PlatformDetails = Record<string, PlatformDetail>;

const OPTIONS = [
  { key: "platform", label: "Through the app" },
  { key: "subcontract", label: "Subcontracted" },
] as const;

export const defaultEngagement = (name: string): "platform" | "subcontract" =>
  PLATFORMS.some((p) => p.name === name && !/own /.test(p.name) && p.name !== "Other") ? "platform" : "subcontract";

/** Per-company contract details: how you work with each one. Shared by onboarding and Profile. */
export function PlatformDetailsEditor({ platforms, details, onChange }:
  { platforms: string[]; details: PlatformDetails; onChange: (d: PlatformDetails) => void }) {
  const { colors } = useTheme();
  if (!platforms.length) return null;
  const set = (name: string, patch: PlatformDetail) =>
    onChange({ ...details, [name]: { ...details[name], ...patch } });
  return (
    <View>
      {platforms.map((name) => {
        const eng = details[name]?.engagement ?? defaultEngagement(name);
        return (
          <View key={name} style={{ paddingVertical: 10 }}>
            <AppText variant="bodySemi" style={{ marginBottom: 8 }}>{name}</AppText>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {OPTIONS.map((o) => {
                const active = eng === o.key;
                return (
                  <Pressable key={o.key} testID={`engagement-${name}-${o.key}`}
                    onPress={() => set(name, { engagement: o.key })}
                    style={{ flex: 1, minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center",
                      backgroundColor: colors.surface, borderWidth: active ? 1.5 : 1,
                      borderColor: active ? colors.accent : colors.border }}>
                    <AppText variant={active ? "bodySemi" : "body"} color={active ? colors.accent : colors.dim}
                      numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{o.label}</AppText>
                  </Pressable>
                );
              })}
            </View>
            {eng === "subcontract" ? (
              <ListRow label="I invoice them with my ABN"
                right={<Toggle testID={`invoice-abn-${name}`} value={!!details[name]?.invoice_abn}
                  onChange={() => set(name, { invoice_abn: !details[name]?.invoice_abn })} />} />
            ) : null}
          </View>
        );
      })}
      <AppText variant="caption" color={colors.dim}>
        Subcontracted means you work for a company as a contractor, not an employee. You can change this any time in Profile.
      </AppText>
    </View>
  );
}
