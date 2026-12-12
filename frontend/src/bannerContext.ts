import { createContext, useContext } from "react";

// True while the trial banner is showing above the tabs — it already covers the
// status bar, so screens must not add the top safe-area inset a second time.
export const BannerOnContext = createContext(false);
export const useBannerOn = () => useContext(BannerOnContext);
