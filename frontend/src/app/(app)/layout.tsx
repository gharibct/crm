import { AppFooter } from "@/components/shell/app-footer";
import { AppHeader } from "@/components/shell/app-header";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { AuthGuard } from "@/components/shell/auth-guard";

// Every screen under (app) is behind AuthGuard. Each page supplies its own
// <main> as a direct flex child next to the sidebar.
export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthGuard>
      <div className="flex min-h-dvh flex-1 flex-col">
        <AppHeader />
        <div className="flex flex-1">
          <AppSidebar />
          {children}
        </div>
        <AppFooter />
      </div>
    </AuthGuard>
  );
}
