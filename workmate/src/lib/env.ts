// Supabase connection settings. The anon / publishable key is designed to be
// public (all access is governed by Row Level Security); it is read on the
// server at request time and handed to the browser. The service-role key is
// only ever read in server-only modules (see supabase/admin.ts).
export function publicSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    "";
  if (!url || !anonKey) return null;
  return { url, anonKey };
}
