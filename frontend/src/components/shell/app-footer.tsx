import { APP_NAME } from "@/lib/app-config";

export function AppFooter() {
  return (
    <footer className="flex h-14 shrink-0 items-center justify-center border-t border-glass-line bg-glass-bar px-8 text-xs text-ink-muted">
      <span>
        © {new Date().getFullYear()} {APP_NAME}
      </span>
    </footer>
  );
}
