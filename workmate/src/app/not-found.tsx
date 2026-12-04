import Link from "next/link";
import { AuthFrame } from "@/components/AuthFrame";

export default function NotFound() {
  return (
    <AuthFrame title="Page not found">
      <Link href="/" className="btn btn-primary">Go to dashboard</Link>
    </AuthFrame>
  );
}
