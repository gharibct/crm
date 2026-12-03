import { AppFooter } from "@/components/shell/app-footer";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { AuthGuard } from "@/components/shell/auth-guard";
import { MobileBar } from "@/components/shell/mobile-bar";

// Every screen under (app) is behind AuthGuard. No top header on desktop (redesign): the sidebar carries the app
// name, Work as, notifications and the user; phones get a slim MobileBar instead. Each page supplies its own
// <main> as a direct flex child next to the sidebar.
export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthGuard>
      <div className="flex min-h-dvh flex-1 flex-col">
        <MobileBar />
        <div className="flex flex-1">
          <AppSidebar />
          {children}
        </div>
        <AppFooter />
      </div>
    </AuthGuard>
  );
}
