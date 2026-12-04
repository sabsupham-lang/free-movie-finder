"use client";
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;
let key = "";

export function supabaseBrowser(cfg: { url: string; anonKey: string }): SupabaseClient {
  const k = cfg.url + cfg.anonKey;
  if (!client || key !== k) {
    client = createBrowserClient(cfg.url, cfg.anonKey);
    key = k;
  }
  return client;
}
