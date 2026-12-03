import React, { useState } from "react";
import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/src/theme";
import { platformsForWorkType } from "@/src/config";
import { AppText, Input, SecondaryButton } from "@/src/ui";

/** Everyone you drive or deliver for: chosen companies as chips, a free-text add box, and quick-add suggestions. */
export function CompanyPicker({ selected, workType, onChange }:
  { selected: string[]; workType: string; onChange: (next: string[]) => void }) {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const has = (n: string) => selected.some((x) => x.toLowerCase() === n.toLowerCase());
  const add = (raw: string) => {
    const n = raw.trim().slice(0, 40);
    if (n && !has(n)) onChange([...selected, n]);
  };
  const suggestions = platformsForWorkType(workType as any).map((p) => p.name).filter((n) => n !== "Other" && !has(n));
  return (
    <View>
      {selected.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
          {selected.filter((n) => n !== "Other").map((n) => (
            <Pressable key={n} testID={`company-${n}`} onPress={() => onChange(selected.filter((x) => x !== n))}
              accessibilityLabel={`Remove ${n}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 14, paddingRight: 10, paddingVertical: 9,
                borderRadius: 999, backgroundColor: colors.accent + "24", borderWidth: 1, borderColor: colors.accent + "73" }}>
              <AppText variant="bodyMed" color={colors.accent}>{n}</AppText>
              <Ionicons name="close" size={16} color={colors.accent} />
            </Pressable>
          ))}
        </View>
      ) : (
        <AppText variant="caption" color={colors.dim} style={{ marginBottom: 12 }}>
          No work platforms yet. Add every business you drive or deliver for.
        </AppText>
      )}

      <Input testID="company-input" value={text} onChangeText={setText} autoCapitalize="words"
        placeholder="e.g. Uber, 13cabs, Toll Couriers" returnKeyType="done"
        onSubmitEditing={() => { add(text); setText(""); }} />
      <SecondaryButton testID="company-add" label="Add platform" icon="add" disabled={!text.trim()}
        style={{ marginTop: 10 }} onPress={() => { add(text); setText(""); }} />

      {suggestions.length ? (
        <View style={{ marginTop: 16 }}>
          <AppText variant="caption" color={colors.dim} style={{ marginBottom: 8 }}>Quick add</AppText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {suggestions.map((n) => (
              <Pressable key={n} testID={`company-suggest-${n}`} onPress={() => add(n)}
                style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, paddingVertical: 8,
                  borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
                <Ionicons name="add" size={14} color={colors.dim} />
                <AppText variant="caption" color={colors.text}>{n}</AppText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}
