import { APP_NAME } from "@/lib/app-config";

export function AppFooter() {
  return (
    <footer className="flex h-14 shrink-0 items-center justify-center border-t border-slate-200 bg-white px-8 text-sm text-slate-600">
      <span>
        © {new Date().getFullYear()} {APP_NAME}
      </span>
    </footer>
  );
}
