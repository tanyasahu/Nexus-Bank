import { BankingProvider } from "@/components/shell/banking-context";
import { CustomerShell } from "@/components/shell/customer-shell";

/** Every activated-customer page shares the shell and one overview load. */
export default function BankLayout({ children }: { children: React.ReactNode }) {
  return (
    <BankingProvider>
      <CustomerShell>{children}</CustomerShell>
    </BankingProvider>
  );
}
