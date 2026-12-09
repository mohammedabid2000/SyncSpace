import Button from "../components/Button";
import GoogleIcon from "./GoogleIcon";

import { API_URL, allowSessionRestore } from "../api/client";
const GOOGLE_AUTH_URL = import.meta.env.VITE_GOOGLE_AUTH_URL || `${API_URL}/auth/google`;

interface GoogleAuthOptionProps {
  label?: string;
  dividerText: string;
}

function GoogleAuthOption({ label = "Continue with Google", dividerText }: GoogleAuthOptionProps) {
  function handleGoogleAuth() {
    allowSessionRestore();
    window.location.assign(GOOGLE_AUTH_URL);
  }

  return (
    <>
      <Button
        variant="subtle"
        type="button"
        onClick={handleGoogleAuth}
        className="w-full bg-card"
      >
        <GoogleIcon />
        {label}
      </Button>

      <div
        className="my-5 flex items-center gap-3"
        role="separator"
        aria-label="Alternative authentication option"
      >
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <span className="text-xs font-medium text-muted-foreground">{dividerText}</span>
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>
    </>
  );
}

export default GoogleAuthOption;
