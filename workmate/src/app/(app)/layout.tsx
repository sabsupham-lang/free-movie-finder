import { redirect } from "next/navigation";
import { currentUser } from "@/lib/supabase/server";
import { WorkDataProvider } from "@/components/WorkData";
import { AppShell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { sb, user } = await currentUser();
  if (!sb) redirect("/setup");
  if (!user) redirect("/login");
  return (
    <WorkDataProvider userId={user.id} email={user.email ?? ""}>
      <AppShell>{children}</AppShell>
    </WorkDataProvider>
  );
}
