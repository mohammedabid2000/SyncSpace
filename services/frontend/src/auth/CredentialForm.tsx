import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import Button from "../components/Button";
import { PasswordField, TextField } from "../components/TextField";
import GoogleAuthOption from "./GoogleAuthOption";
import { useAuth } from "./authContext";
import { errorMessage } from "../api/client";
import { safeNext } from "./safeNext";

export interface CredentialField {
  id: string;
  label: string;
  type: string;
  autoComplete: string;
  hint?: string;
  maxLength?: number;
  validate: (value: string) => string;
}

// The auth service sends Google sign-in errors back as /signin?oauth_error=<code>.
const OAUTH_ERRORS: Record<string, string> = {
  cancelled: "Google sign-in was cancelled. Try again, or sign in with your email.",
};

interface CredentialFormProps {
  fields: CredentialField[];
  submitLabel: string;
  googleLabel?: string;
  dividerText: string;
  mode: "signin" | "signup";
}

export default function CredentialForm({
  fields,
  submitLabel,
  googleLabel,
  dividerText,
  mode,
}: CredentialFormProps) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { signIn, signUp } = useAuth();

  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const oauthError = params.get("oauth_error");
  const [formError, setFormError] = useState(() =>
    oauthError ? OAUTH_ERRORS[oauthError] ?? "Google sign-in failed. Try again." : "",
  );
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    for (const { id, validate } of fields) {
      const error = validate(values[id] ?? "");
      if (error) nextErrors[id] = error;
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setBusy(true);
    setFormError("");
    try {
      if (mode === "signup") {
        await signUp({
          username: values.username ?? "",
          email: values.email ?? "",
          password: values.password ?? "",
        });
      } else {
        await signIn({ username: values.username ?? "", password: values.password ?? "" });
      }
      navigate(safeNext(params.get("next")), { replace: true });
    } catch (error) {
      setFormError(errorMessage(error, "Could not reach the sign-in service. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-8 w-full max-w-sm">
      <GoogleAuthOption label={googleLabel} dividerText={dividerText} />
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {fields.map(({ id, label, type, autoComplete, hint, maxLength }) => {
          const Field = type === "password" ? PasswordField : TextField;
          return (
            <Field
              key={id}
              id={id}
              label={label}
              type={type}
              autoComplete={autoComplete}
              hint={hint}
              maxLength={maxLength}
              value={values[id] ?? ""}
              onChange={(value: string) => setValues((previous) => ({ ...previous, [id]: value }))}
              error={errors[id]}
            />
          );
        })}

        {formError && (
          <p role="alert" className="text-[13px] text-destructive">{formError}</p>
        )}

        <Button type="submit" disabled={busy} className="mt-2 w-full">
          {busy ? "One moment…" : submitLabel}
        </Button>
      </form>
    </div>
  );
}
