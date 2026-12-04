import { AuthFrame } from "@/components/AuthFrame";


export default function Offline() {
  return (
    <AuthFrame title="You're offline" sub="WORKMATE needs a connection to load and confirm your records.">
      <p className="text-sm text-muted">Your clock keeps running on the server even while your phone is offline — nothing is lost. Reconnect and reopen the app to see your live totals.</p>
    </AuthFrame>
  );
}
