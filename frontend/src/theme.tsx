import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { useColorScheme } from "react-native";
import { storage } from "@/src/utils/storage";

export type Mode = "dark" | "light";

export interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  /** Big figures on coloured cards: pale silver in dark mode, soft slate in light. */
  figure: string;
  dim: string;
  accent: string;
  profit: string;
  loss: string;
  warm: string;
  tax: string; // purple — tax figures
  border: string;
  divider: string;
  rowLabel: string;
  gradient: [string, string];
  onGradient: string;
  onAccent: string; // text/icons on solid accent, profit or loss fills
  mode: Mode;
}

const DARK: Palette = {
  bg: "#0A1420",
  surface: "#111F31",
  surfaceAlt: "#16293F",
  text: "#F1F5F9",
  figure: "#D3D9E2",
  dim: "#A6B8CE",
  accent: "#38BDF8",
  profit: "#2BD47D",
  loss: "#FF5C5C",
  warm: "#F2B84B",
  tax: "#A78BFA",
  border: "rgba(140,163,188,0.26)",
  divider: "rgba(140,163,188,0.12)",
  rowLabel: "#CBD5E1",
  // dim brightened ~12% for stronger secondary-text hierarchy on the navy bg
  gradient: ["#0B2545", "#2E7FC2"],
  onGradient: "#F1F5F9",
  onAccent: "#FFFFFF",
  mode: "dark",
};

// Light "Reports redesign" system — one white card style everywhere.
const LIGHT: Palette = {
  bg: "#F2F5FA",
  surface: "#FFFFFF",
  surfaceAlt: "#F1F4F8",
  text: "#0F172A",
  figure: "#475569",
  dim: "#5B6475",
  accent: "#0A5FB8",
  profit: "#13703A",
  loss: "#B3342F",
  warm: "#B45309",
  tax: "#6D3FC9",
  border: "#D5DBE6",
  divider: "#EEF1F6",
  rowLabel: "#334155",
  // gradients retired — kept as flat values for any legacy consumer
  gradient: ["#FFFFFF", "#FFFFFF"],
  onGradient: "#0F172A",
  onAccent: "#FFFFFF",
  mode: "light",
};

// Inter — loaded as static weight files (see app/_layout.tsx).
// Weight is selected by family name so it renders correctly on iOS/Android/web.
export const FONT = {
  display: "Inter-Bold",
  displaySemi: "Inter-SemiBold",
  regular: "Inter-Regular",
  medium: "Inter-Medium",
  semibold: "Inter-SemiBold",
  bold: "Inter-Bold",
  /** Clean dashboard-style digits for live drive readouts. */
  dash: "Barlow-Regular",
};

export const WEIGHT: Record<string, "400" | "500" | "600" | "700"> = {
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
};

/** hex + alpha → rgba string (palette colours are all hex). */
export function tint(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Blend `hex` at alpha over an opaque `base` hex — an opaque tint (no see-through, so no shadow bleed). */
export function solid(hex: string, a: number, base: string): string {
  const f = (x: string) => { const h = x.replace("#", ""); const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const [r1, g1, b1] = f(hex), [r2, g2, b2] = f(base);
  const m = (u: number, v: number) => Math.round(u * a + v * (1 - a));
  return `rgb(${m(r1, r2)},${m(g1, g2)},${m(b1, b2)})`;
}

export type ThemePreference = "system" | "light" | "dark";

interface ThemeCtx {
  colors: Palette;
  mode: Mode; // the mode actually in use
  preference: ThemePreference;
  setMode: (m: Mode) => void;
  setPreference: (p: ThemePreference) => void;
  toggle: () => void;
}

const Ctx = createContext<ThemeCtx>({
  colors: LIGHT,
  mode: "light",
  preference: "system",
  setMode: () => {},
  setPreference: () => {},
  toggle: () => {},
});

const KEY = "gigtax.theme.v3"; // v3: follows the phone's setting by default

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>("system");

  useEffect(() => {
    storage.getItem<ThemePreference>(KEY, "system").then((p) => {
      if (p === "system" || p === "light" || p === "dark") setPreferenceState(p);
    });
  }, []);

  const mode: Mode = preference === "system" ? (system === "light" ? "light" : "dark") : preference;

  const setPreference = useCallback((p: ThemePreference) => {
    setPreferenceState(p);
    storage.setItem(KEY, p);
  }, []);

  const setMode = useCallback((m: Mode) => setPreference(m), [setPreference]);
  const toggle = useCallback(() => setPreference(mode === "dark" ? "light" : "dark"), [mode, setPreference]);

  return (
    <Ctx.Provider value={{ colors: mode === "dark" ? DARK : LIGHT, mode, preference, setMode, setPreference, toggle }}>
      {children}
    </Ctx.Provider>
  );
}

export const useTheme = () => useContext(Ctx);
