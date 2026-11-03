import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Colours live only in src/app/theme.css. A hex value in a component (class string,
  // inline style, chart fill) bypasses the theme, so it fails lint: add a token instead.
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?\\b|\\[#[0-9a-fA-F]{3}\\]/]",
          message: "Hardcoded colour. Define it in src/app/theme.css and use the token (e.g. bg-brand).",
        },
        {
          selector: "TemplateElement[value.raw=/#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?\\b|\\[#[0-9a-fA-F]{3}\\]/]",
          message: "Hardcoded colour. Define it in src/app/theme.css and use the token (e.g. bg-brand).",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
