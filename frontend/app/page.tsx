import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-8">
      <div className="max-w-md w-full text-center space-y-6">
        <h1 className="text-h1 text-deep-navy">NEXUS BANK</h1>
        <p className="text-body text-slate-600">
          Banking that&apos;s easy to read and easy to trust.
        </p>
        <div className="flex gap-3 justify-center">
          <Button asChild>
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/register">Open an account</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
