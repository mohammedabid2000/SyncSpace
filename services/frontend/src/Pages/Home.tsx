import { useEffect, useRef, useState } from "react";
import { Pencil, UserRound } from "lucide-react";
import AppNav from "../components/AppNav";
import Avatar from "../components/Avatar";
import { TextField } from "../components/TextField";
import Button from "../components/Button";
import Card from "../components/Card";
import Toast from "../components/Toast";
import RoomActions from "../rooms/RoomActions";
import { DEFAULT_COVER } from "../data/fixtures";
import { validateEmail } from "../account/validation";
import { useAccount, useAuth } from "../auth/authContext";
import type { Account } from "../data/types";

const MAX_SIZE_MB = 5;

function Home() {
  const account = useAccount();
  const { updateAccount } = useAuth();

  /** Non-null while editing: the unsaved copy of the profile. */
  const [draft, setDraft] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; email?: string }>({});
  const [toast, setToast] = useState("");
  const [saving, setSaving] = useState(false);
  const previewUrls = useRef(new Set<string>());

  const shown = draft ?? account;
  const cover = shown.cover ?? DEFAULT_COVER;

  useEffect(() => {
    const urls = previewUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  // Release previews the user replaced or discarded
  useEffect(() => {
    const shownUrls = new Set([account.photo, account.cover, draft?.photo, draft?.cover]);
    for (const url of previewUrls.current) {
      if (!shownUrls.has(url)) {
        URL.revokeObjectURL(url);
        previewUrls.current.delete(url);
      }
    }
  }, [account, draft]);

  function startEditing() {
    setDraft(account);
    setFieldErrors({});
    setError("");
  }

  function cancelEditing() {
    setDraft(null);
    setError("");
  }

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;

    const name = draft.name.trim();
    const email = draft.email.trim();
    const nextErrors = {
      username: !/^[A-Za-z0-9_]{3,20}$/.test(name)
        ? "3 to 20 characters: letters, numbers and _ only"
        : "",
      email: validateEmail(email),
    };
    setFieldErrors(nextErrors);
    if (nextErrors.username || nextErrors.email) return;

    setSaving(true);
    try {
      // TODO(backend): PATCH /users/me, and upload the photos, then apply the response
      updateAccount({ ...draft, name, email });
      setDraft(null);
      setError("");
      setToast("Profile saved");
    } finally {
      setSaving(false);
    }
  }

  /** Shared by both uploads: validates the file, then shows a local preview. */
  function handleImage(event: React.ChangeEvent<HTMLInputElement>, field: "photo" | "cover") {
    const file = event.target.files?.[0];
    event.target.value = ""; // lets the user pick the same file again later
    if (!file || !draft) return;

    if (!file.type.startsWith("image/")) {
      setError("Choose an image file (JPG, PNG or WebP)");
      return;
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      setError(`The image must be smaller than ${MAX_SIZE_MB} MB`);
      return;
    }

    setError("");
    const url = URL.createObjectURL(file);
    previewUrls.current.add(url);
    setDraft({ ...draft, [field]: url });
  }

  return (
    <div className="min-h-screen">
      <AppNav />

      <main className="mx-auto max-w-6xl px-4 pt-6 pb-16 md:px-6 md:pt-8">
        {/* ===== PROFILE CARD ===== */}
        <Card as="section" className="overflow-hidden">
          {/* Cover photo: the user's upload, or the default cover */}
          <div className="relative h-44 md:h-72">
            {/* object-right: the default cover has its logo on the right, keep it visible on narrow screens */}
            <img
              src={cover}
              alt=""
              className={`h-full w-full object-cover ${cover === DEFAULT_COVER ? "object-right" : ""}`}
            />

            {draft && (
              <label className="absolute right-4 top-4 flex size-10 cursor-pointer items-center justify-center rounded-full bg-card text-secondary shadow-[0_2px_8px_rgb(13_36_52/16%)] transition-colors duration-150 hover:bg-accent focus-within:ring-2 focus-within:ring-ring">
                <Pencil className="size-[18px]" aria-hidden="true" />
                <span className="sr-only">Change cover photo</span>
                <input type="file" accept="image/*" className="sr-only" onChange={(event) => handleImage(event, "cover")} />
              </label>
            )}
          </div>

          <div className="px-6 pb-8 md:px-8">
            <div className="flex flex-col gap-4 md:flex-row md:gap-8">
              {/* Big profile photo, overlapping the cover (negative margin-top) */}
              <div className="relative z-10 -mt-16 size-32 shrink-0 md:-mt-20 md:size-40">
                <Avatar
                  src={shown.photo}
                  name={account.name}
                  className="size-full border-4 border-card text-5xl"
                />
                {draft && (
                  <label className="absolute bottom-1 right-1 flex size-10 cursor-pointer items-center justify-center rounded-full border-2 border-card bg-secondary text-white transition-colors duration-150 hover:bg-secondary-hover focus-within:ring-2 focus-within:ring-ring md:bottom-2 md:right-2">
                    <Pencil className="size-4" aria-hidden="true" />
                    <span className="sr-only">Change profile photo</span>
                    <input type="file" accept="image/*" className="sr-only" onChange={(event) => handleImage(event, "photo")} />
                  </label>
                )}
              </div>

              {/* A form, so pressing Enter in an input also saves */}
              <form onSubmit={saveProfile} noValidate className="min-w-0 flex-1 md:pt-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h1 className="truncate text-[28px] font-medium leading-tight tracking-[-0.01em] text-secondary md:text-[32px]">
                      {account.name}
                    </h1>
                    <p className="mt-1 truncate text-muted-foreground">{account.email}</p>
                  </div>

                  {draft ? (
                    <div className="flex shrink-0 gap-2">
                      <Button variant="subtle" onClick={cancelEditing}>Cancel</Button>
                      <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
                    </div>
                  ) : (
                    <Button variant="subtle" onClick={startEditing} className="w-fit shrink-0">
                      <UserRound className="size-4" aria-hidden="true" />
                      Edit profile
                    </Button>
                  )}
                </div>

                {error && (
                  <p role="alert" className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {error}
                  </p>
                )}

                {draft && (
                  <div className="mt-6 grid max-w-md gap-4 border-t border-border pt-6">
                    <TextField
                      id="edit-username"
                      label="Username"
                      autoComplete="username"
                      maxLength={20}
                      value={draft.name}
                      onChange={(name) => setDraft({ ...draft, name })}
                      error={fieldErrors.username}
                    />
                    <TextField
                      id="edit-email"
                      label="Email"
                      type="email"
                      autoComplete="email"
                      value={draft.email}
                      onChange={(email) => setDraft({ ...draft, email })}
                      error={fieldErrors.email}
                    />
                  </div>
                )}
              </form>
            </div>
          </div>
        </Card>

        <RoomActions />
      </main>

      <Toast message={toast} onDone={() => setToast("")} />
    </div>
  );
}

export default Home;
