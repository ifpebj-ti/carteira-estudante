"use client";

import { useState } from "react";
import { CheckCircle2, Circle, Eye, EyeOff } from "lucide-react";
import { getPasswordChecks } from "@/services/password";

interface PasswordInputFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  autoComplete?: string;
}

export function PasswordInputField({
  id,
  label,
  value,
  onChange,
  disabled = false,
  placeholder = "••••••••",
  autoComplete = "new-password",
}: PasswordInputFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div>
      <label
        htmlFor={id}
        className="block text-xs sm:text-sm font-semibold text-slate-700 mb-1"
      >
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          disabled={disabled}
          className="w-full px-3.5 py-2 pr-9 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 transition-colors text-xs sm:text-sm"
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? `Ocultar ${label}` : `Mostrar ${label}`}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
        >
          {visible ? (
            <EyeOff className="w-4 h-4" />
          ) : (
            <Eye className="w-4 h-4" />
          )}
        </button>
      </div>
    </div>
  );
}

export function PasswordRequirements({ password }: { password: string }) {
  const checks = getPasswordChecks(password);

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
      <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
        Requisitos da nova senha:
      </p>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
        {checks.map((rule) => (
          <li
            key={rule.id}
            className={`flex items-center gap-1.5 ${
              rule.met ? "text-emerald-700 font-medium" : "text-slate-500"
            }`}
          >
            {rule.met ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ) : (
              <Circle className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            )}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
