import { validateEmail } from "../account/validation";
import AuthLayout from "../auth/AuthLayout";
import CredentialForm from "../auth/CredentialForm";
import type { CredentialField } from "../auth/CredentialForm";

const fields: CredentialField[] = [
  {
    id: "username", label: "Username", type: "text", autoComplete: "username",
    validate: (value) => /^[A-Za-z0-9_]{3,32}$/.test(value.trim()) ? "" : "Use 3 to 32 letters, numbers, or underscores",
  },
  {
    id: "email", label: "Email", type: "email", autoComplete: "email",
    validate: validateEmail,
  },
  {
    id: "password", label: "Password", type: "password", autoComplete: "new-password",
    hint: "At least 8 characters",
    validate: (value) => value.length < 8 ? "Use at least 8 characters" : "",
  },
];

export default function SignUp() {
  return (
    <AuthLayout
      title="Create your account"
      subtitle="Start rooms and watch together with friends"
      footer="Already have an account?"
      linkTo="/signin"
      linkText="Sign in"
    >
      <CredentialForm
        mode="signup"
        fields={fields}
        submitLabel="Create account"
        googleLabel="Sign up with Google"
        dividerText="or create an account with email"
      />
    </AuthLayout>
  );
}
