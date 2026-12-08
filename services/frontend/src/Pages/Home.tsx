import { useState } from "react";
import { UserRound } from "lucide-react";
import AppNav from "../components/AppNav";
import Avatar from "../components/Avatar";
import { TextField } from "../components/TextField";
import Button from "../components/Button";
import Card from "../components/Card";
import Toast from "../components/Toast";
import RoomActions from "../rooms/RoomActions";
import DEFAULT_COVER from "../assets/defaultCover.webp";
import { errorMessage } from "../api/client";
import { useAccount, useAuth } from "../auth/authContext";
import type { Account } from "../data/types";

function Home() {
  const account = useAccount();
  const { updateAccount } = useAuth();

  /** Non-null while editing: the unsaved copy of the profile. */
  const [draft, setDraft] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [saving, setSaving] = useState(false);

  const shown = draft ?? account;
  const cover = shown.cover ?? DEFAULT_COVER;

  function startEditing() {
    setDraft(account);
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
    const photo = draft.photo?.trim() ?? "";
    if (!name || name.length > 100) {
      setError("Enter a display name of up to 100 characters.");
      return;
    }
    if (photo && !URL.canParse(photo)) {
      setError("Enter a valid avatar URL.");
      return;
    }
    if (photo && !["https:", "http:"].includes(new URL(photo).protocol)) {
      setError("Use an HTTP or HTTPS avatar URL.");
      return;
    }

    setSaving(true);
    try {
      await updateAccount({ name, photo });
      setDraft(null);
      setError("");
      setToast("Profile saved");
    } catch (error) {
      setError(errorMessage(error, "Could not save your profile. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen">
      <AppNav />

      <main className="mx-auto max-w-6xl px-4 pt-6 pb-16 md:px-6 md:pt-8">
        {/* ===== PROFILE CARD ===== */}
        <Card as="section" className="overflow-hidden">
          {/* Keep the default cover logo visible on narrow screens. */}
          <div className="relative h-44 md:h-72">
            <img
              src={cover}
              alt=""
              className={`h-full w-full object-cover ${cover === DEFAULT_COVER ? "object-right" : ""}`}
            />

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
              </div>

              {/* A form, so pressing Enter in an input also saves */}
              <form onSubmit={saveProfile} noValidate className="min-w-0 flex-1 md:pt-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h1 className="truncate text-[28px] font-medium leading-tight tracking-[-0.01em] text-secondary md:text-[32px]">
                      {account.name}
                    </h1>
                    <p className="mt-1 truncate text-muted-foreground">{account.username ? `@${account.username} · ` : ""}{account.email}</p>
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
                      id="edit-display-name"
                      label="Display name"
                      maxLength={100}
                      value={draft.name}
                      onChange={(name) => setDraft({ ...draft, name })}
                    />
                    <TextField
                      id="edit-avatar"
                      label="Avatar image URL"
                      type="url"
                      value={draft.photo ?? ""}
                      onChange={(photo) => setDraft({ ...draft, photo })}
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
