import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
  validateEmail,
  validateNewPassword,
  validateUsername,
} from "../account/validation";
import AuthLayout from "../auth/AuthLayout";
import CredentialForm from "../auth/CredentialForm";
import type { CredentialField } from "../auth/CredentialForm";

const fields: CredentialField[] = [
  {
    id: "username", label: "Username", type: "text", autoComplete: "username",
    maxLength: USERNAME_MAX_LENGTH,
    validate: validateUsername,
  },
  {
    id: "email", label: "Email", type: "email", autoComplete: "email",
    maxLength: EMAIL_MAX_LENGTH,
    validate: validateEmail,
  },
  {
    id: "password", label: "Password", type: "password", autoComplete: "new-password",
    hint: "At least 8 characters",
    maxLength: PASSWORD_MAX_LENGTH,
    validate: validateNewPassword,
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
