"use client";

import { useRef, useState } from "react";
import { controlClass, FormField } from "@/components/quote/FormField";
import { suggestEmail } from "@/lib/quote";

type EmailFieldProps = {
  defaultValue?: string;
  error?: string;
};

/**
 * Required email, with a "did you mean gmail.com?" hint for common typos —
 * staff send the ใบเสนอราคา to this address, so a typo means it never arrives.
 */
export function EmailField({ defaultValue, error }: EmailFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);

  const describedBy = ["email-hint", error && "email-error", suggestion && "email-suggestion"]
    .filter(Boolean)
    .join(" ");

  return (
    <FormField
      id="email"
      label="อีเมล"
      hint="สำหรับส่งใบเสนอราคา"
      required
      error={error}
    >
      <input
        ref={inputRef}
        id="email"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        defaultValue={defaultValue}
        className={controlClass}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        onBlur={(e) => setSuggestion(suggestEmail(e.currentTarget.value))}
        onChange={() => setSuggestion(null)}
      />
      {suggestion && (
        <p id="email-suggestion" className="mt-1.5 text-[0.85rem] text-text-muted">
          หมายถึง{" "}
          <button
            type="button"
            className="font-medium text-accent-text underline underline-offset-2"
            onClick={() => {
              if (inputRef.current) inputRef.current.value = suggestion;
              setSuggestion(null);
            }}
          >
            {suggestion}
          </button>{" "}
          ใช่ไหม?
        </p>
      )}
    </FormField>
  );
}
