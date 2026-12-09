import { useRef, useState } from "react";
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
  const [readingPhoto, setReadingPhoto] = useState(false);
  const photoRequest = useRef(0);

  async function selectAvatar(file?: File) {
    if (!file) return;
    const request = ++photoRequest.current;
    setError("");
    setReadingPhoto(true);
    try {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
        throw new Error("Choose a JPEG, PNG, or WebP image up to 5 MB.");
      }
      const bitmap = await createImageBitmap(file);
      try {
        const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare that image.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const photo = canvas.toDataURL("image/jpeg", 0.85);
        if (request === photoRequest.current) {
          setDraft((current) => current ? { ...current, photo } : current);
        }
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (request === photoRequest.current) setError(error instanceof Error ? error.message : "Could not read that image.");
    } finally {
      if (request === photoRequest.current) setReadingPhoto(false);
    }
  }

  const shown = draft ?? account;
  const cover = shown.cover ?? DEFAULT_COVER;

  function startEditing() {
    setDraft(account);
    setError("");
  }

  function cancelEditing() {
    photoRequest.current++;
    setReadingPhoto(false);
    setDraft(null);
    setError("");
  }

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || readingPhoto || saving) return;

    const name = draft.name.trim();
    const photo = draft.photo?.trim() ?? "";
    if (!name || name.length > 100) {
      setError("Enter a display name of up to 100 characters.");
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
                    <p className="mt-1 truncate text-muted-foreground">{account.email}</p>
                  </div>

                  {draft ? (
                    <div className="flex shrink-0 gap-2">
                      <Button variant="subtle" onClick={cancelEditing}>Cancel</Button>
                      <Button type="submit" disabled={saving || readingPhoto}>{saving ? "Saving…" : "Save"}</Button>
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
                    <div className="grid gap-2">
                      <label htmlFor="edit-avatar" className="text-sm font-medium text-secondary">Upload avatar</label>
                      <input
                        id="edit-avatar"
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={saving}
                        onChange={(event) => { void selectAvatar(event.currentTarget.files?.[0]); }}
                        className="text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-accent file:px-3 file:py-2 file:font-medium file:text-secondary"
                      />
                      {readingPhoto && <p role="status" className="text-sm">Preparing image…</p>}
                      {draft.photo && <Button variant="outline" size="sm" className="w-fit" disabled={saving || readingPhoto} onClick={() => setDraft({ ...draft, photo: "" })}>Remove avatar</Button>}
                    </div>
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
