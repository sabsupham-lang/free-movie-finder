"use client";
import { createContext, useContext, useMemo } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/browser";

type Cfg = { url: string; anonKey: string } | null;
const Ctx = createContext<{ cfg: Cfg; sb: SupabaseClient | null }>({ cfg: null, sb: null });

export function ConfigProvider({ config, children }: { config: Cfg; children: React.ReactNode }) {
  const value = useMemo(() => ({ cfg: config, sb: config ? supabaseBrowser(config) : null }), [config]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSupabase(): SupabaseClient {
  const { sb } = useContext(Ctx);
  if (!sb) throw new Error("WORKMATE is not connected to its database yet.");
  return sb;
}

export function useIsConfigured() {
  return !!useContext(Ctx).cfg;
}
