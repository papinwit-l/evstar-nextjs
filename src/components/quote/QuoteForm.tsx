"use client";

import { useActionState } from "react";
import { submitQuote } from "@/lib/actions/quote";
import { EmailField } from "@/components/quote/EmailField";
import { controlClass, FormField } from "@/components/quote/FormField";
import { OptionCards } from "@/components/quote/OptionCards";
import { Turnstile } from "@/components/quote/Turnstile";
import type { QuoteOptions } from "@/lib/api/quote";
import {
  HONEYPOT_FIELD,
  initialQuoteState,
  propertyTypes,
  type QuoteDefaults,
} from "@/lib/quote";

/** Set together with TURNSTILE_SECRET_KEY on the server; empty = no widget */
const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

function Legend({ step, children }: { step: number; children: string }) {
  return (
    <legend className="flex items-baseline gap-2.5 text-[1.15rem] font-semibold">
      <span className="text-[0.82rem] font-semibold text-accent-text">
        {String(step).padStart(2, "0")}
      </span>
      {children}
    </legend>
  );
}

type QuoteFormProps = {
  defaults: QuoteDefaults;
  /** Model and meter-size lists (from WordPress) */
  options: QuoteOptions;
  /** Message after a successful submit (from the CMS); empty → default text */
  thankYou?: string;
};

export function QuoteForm({ defaults, options, thankYou }: QuoteFormProps) {
  const { chargerModels, meterSizes } = options;
  const [state, formAction, pending] = useActionState(
    submitQuote,
    initialQuoteState,
  );

  if (state.status === "success") {
    return (
      <div className="rounded-[18px] bg-surface-dim p-[clamp(28px,4vw,48px)] text-center">
        <h2 className="text-[1.6rem] font-semibold">
          ได้รับข้อมูลแล้ว ขอบคุณครับ
        </h2>
        <p className="mx-auto mt-3 max-w-[40ch] whitespace-pre-line text-text-muted text-pretty">
          {thankYou ||
            "ทีมงานจะโทรกลับตามเบอร์ที่แจ้งไว้เพื่อสอบถามรายละเอียด แล้วส่งใบเสนอราคาทางอีเมล หากต้องการส่งรูปตู้ไฟหรือจุดติดตั้งเพิ่มเติม ส่งทาง LINE ได้เลย"}
        </p>
        {state.reference && (
          <p className="mt-5 text-[0.95rem] text-text-muted">
            เลขที่อ้างอิง{" "}
            <span className="font-semibold text-text">{state.reference}</span>
          </p>
        )}
      </div>
    );
  }

  // After an error the form remounts (key) with what was typed as defaults:
  // React resets uncontrolled fields after every action, selects included.
  const values = state.values ?? {};

  return (
    <form
      key={state.attempt ?? 0}
      action={formAction}
      noValidate
      className="grid gap-10"
    >
      {state.message && (
        <p
          role="alert"
          className="rounded-[14px] bg-accent-pale px-4 py-3 text-[0.95rem] text-accent-dark"
        >
          {state.message}
        </p>
      )}

      <fieldset className="grid gap-3">
        <Legend step={1}>สถานที่ติดตั้ง</Legend>
        <OptionCards
          name="propertyType"
          options={propertyTypes}
          defaultValue={values.propertyType ?? defaults.propertyType}
          columns="sm:grid-cols-4"
          invalid={Boolean(state.errors.propertyType)}
          describedBy={
            state.errors.propertyType ? "propertyType-error" : undefined
          }
        />
        {state.errors.propertyType && (
          <p
            id="propertyType-error"
            role="alert"
            className="text-[0.85rem] text-error"
          >
            {state.errors.propertyType}
          </p>
        )}
      </fieldset>

      <fieldset className="grid gap-3">
        <Legend step={2}>ระบบไฟฟ้า</Legend>
        <FormField
          id="meterSize"
          label="ขนาดมิเตอร์ไฟฟ้า"
          hint="ดูได้จากตัวเลขบนหน้ามิเตอร์ เช่น 15(45) — ถ้าไม่แน่ใจ เลือก “ไม่ทราบ” ได้"
          error={state.errors.meterSize}
        >
          <select
            id="meterSize"
            name="meterSize"
            defaultValue={values.meterSize ?? ""}
            className={controlClass}
            aria-invalid={Boolean(state.errors.meterSize)}
            aria-describedby="meterSize-hint"
          >
            <option value="">เลือกขนาดมิเตอร์</option>
            {meterSizes.map((size) => (
              <option key={size.value} value={size.value}>
                {size.label}
              </option>
            ))}
          </select>
        </FormField>
      </fieldset>

      <fieldset className="grid gap-3">
        <Legend step={3}>รุ่นที่สนใจ</Legend>
        <FormField id="model" label="เลือกรุ่น" error={state.errors.model}>
          <select
            id="model"
            name="model"
            defaultValue={values.model ?? defaults.model ?? ""}
            className={controlClass}
            aria-invalid={Boolean(state.errors.model)}
          >
            <option value="">ยังไม่ระบุ</option>
            {chargerModels.map((model) => (
              <option key={model.value} value={model.value}>
                {model.label}
              </option>
            ))}
          </select>
        </FormField>
      </fieldset>

      <fieldset className="grid gap-5">
        <Legend step={4}>ข้อมูลติดต่อ</Legend>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField
            id="name"
            label="ชื่อผู้ติดต่อ"
            required
            error={state.errors.name}
          >
            <input
              id="name"
              name="name"
              autoComplete="name"
              defaultValue={values.name}
              className={controlClass}
              aria-invalid={Boolean(state.errors.name)}
              aria-describedby={state.errors.name ? "name-error" : undefined}
            />
          </FormField>

          <FormField
            id="phone"
            label="เบอร์โทรศัพท์"
            required
            error={state.errors.phone}
          >
            <input
              id="phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="08x-xxx-xxxx"
              defaultValue={values.phone}
              className={controlClass}
              aria-invalid={Boolean(state.errors.phone)}
              aria-describedby={state.errors.phone ? "phone-error" : undefined}
            />
          </FormField>

          <EmailField defaultValue={values.email} error={state.errors.email} />

          <FormField
            id="lineId"
            label="LINE ID"
            hint="ไม่บังคับ"
            error={state.errors.lineId}
          >
            <input
              id="lineId"
              name="lineId"
              defaultValue={values.lineId}
              className={controlClass}
              aria-invalid={Boolean(state.errors.lineId)}
            />
          </FormField>
        </div>

        <FormField
          id="area"
          label="พื้นที่ติดตั้ง"
          hint="เขต/อำเภอ และจังหวัด"
          error={state.errors.area}
        >
          <input
            id="area"
            name="area"
            defaultValue={values.area}
            className={controlClass}
            aria-invalid={Boolean(state.errors.area)}
          />
        </FormField>

        <FormField
          id="note"
          label="รายละเอียดเพิ่มเติม"
          hint="ไม่บังคับ"
          error={state.errors.note}
        >
          <textarea
            id="note"
            name="note"
            rows={4}
            defaultValue={values.note}
            className={controlClass}
            aria-invalid={Boolean(state.errors.note)}
          />
        </FormField>
      </fieldset>

      {/* Which CTA the visitor came from */}
      <input
        type="hidden"
        name="intent"
        value={values.intent ?? defaults.intent ?? "quote"}
      />

      {/* Honeypot: hidden from people and screen readers, bots fill it */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor={HONEYPOT_FIELD}>เว็บไซต์</label>
        <input
          id={HONEYPOT_FIELD}
          name={HONEYPOT_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
        />
      </div>

      <div className="grid gap-4">
        <label className="flex items-start gap-3 text-[0.9rem] text-text-muted">
          <input
            type="checkbox"
            name="consent"
            value="yes"
            defaultChecked={state.status === "error" && !state.errors.consent}
            className="mt-1 size-4 shrink-0 accent-[var(--color-accent-text)]"
            aria-invalid={Boolean(state.errors.consent)}
          />
          <span>
            ยินยอมให้ EVSTAR SOLUTIONS
            เก็บและใช้ข้อมูลนี้เพื่อติดต่อกลับและเสนอราคา ตาม
            <a
              href="/privacy-policy"
              className="text-accent-text underline underline-offset-2"
            >
              นโยบายความเป็นส่วนตัว
            </a>
          </span>
        </label>
        {state.errors.consent && (
          <p role="alert" className="text-[0.85rem] text-error">
            {state.errors.consent}
          </p>
        )}

        {turnstileSiteKey && <Turnstile siteKey={turnstileSiteKey} />}

        <button
          type="submit"
          disabled={pending}
          className="justify-self-start rounded-full bg-cta px-7 py-3 font-medium text-on-cta transition-colors hover:bg-cta-hover disabled:opacity-60"
        >
          {pending ? "กำลังส่ง…" : "ส่งข้อมูล"}
        </button>
      </div>
    </form>
  );
}
