import type { Metadata } from "next";
import { LayoutGrid } from "lucide-react";

import { LoginForm } from "@/components/auth/login-form";
import { APP_NAME, APP_TAGLINE } from "@/lib/app-config";

export const metadata: Metadata = {
  title: `Sign In | ${APP_NAME}`,
};

export default function LoginPage() {
  return (
    <div className="flex h-dvh flex-1">
      {/* Brand panel: replace the copy and imagery for the product. */}
      <div className="relative hidden w-1/2 flex-col justify-center overflow-y-auto bg-gradient-to-b from-login-from to-login-to p-12 lg:flex">
        <div
          aria-hidden
          className="absolute inset-0 [background-image:radial-gradient(rgba(148,163,184,0.10)_1px,transparent_1px)] [background-size:26px_26px]"
        />
        <div className="relative w-full">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-xl bg-surface/10 text-white">
              <LayoutGrid className="size-6" />
            </div>
            <span className="text-2xl font-bold text-white">{APP_NAME}</span>
          </div>
          <h1 className="mt-10 text-5xl leading-[1.2] font-bold tracking-tight text-white">{APP_TAGLINE}</h1>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-y-auto bg-surface px-6 py-12">
        <div className="w-full max-w-md">
          <LoginForm />
        </div>
      </div>
    </div>
  );
}
