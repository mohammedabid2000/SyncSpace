import AuthLayout from "../auth/AuthLayout";
import CredentialForm from "../auth/CredentialForm";
import type { CredentialField } from "../auth/CredentialForm";

const fields: CredentialField[] = [
  {
    id: "username", label: "Username or email", type: "text", autoComplete: "username",
    validate: (value) => value.trim() ? "" : "Enter your username or email",
  },
  {
    id: "password", label: "Password", type: "password", autoComplete: "current-password",
    validate: (value) => value ? "" : "Enter your password",
  },
];

export default function SignIn() {
  return (
    <AuthLayout
      title="Sign in"
      subtitle="Choose how you want to sign in"
      footer="New to SyncSpace?"
      linkTo="/signup"
      linkText="Create an account"
    >
      <CredentialForm mode="signin" fields={fields} submitLabel="Sign in" dividerText="or use your username or email" />
    </AuthLayout>
  );
}
