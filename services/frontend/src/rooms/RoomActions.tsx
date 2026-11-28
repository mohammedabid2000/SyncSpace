import { useState } from "react";
import { useNavigate } from "react-router";
import { Globe, LogIn, Lock, Plus } from "lucide-react";
import PopUp from "../components/PopUp";
import { TextField } from "../components/TextField";
import Button from "../components/Button";
import Card from "../components/Card";
import { MAX_ROOM_NAME, roomNameLength, validRoomName } from "./roomName";
import { createRoom, roomIdFromInvite } from "../data/rooms";
import type { RoomVisibility } from "../data/types";
import { useAccount } from "../auth/authContext";

// Create a room, or join one from an invite link or code.
//
// Both paths end at /room/:roomId — the room's identity lives in the URL, so the
// invite link a host copies opens the same room for whoever follows it.

const DEFAULT_PEOPLE_LIMIT = 10;

export default function RoomActions() {
  const navigate = useNavigate();
  const account = useAccount();

  const [dialog, setDialog] = useState<"create" | "join" | null>(null);
  const [roomCode, setRoomCode] = useState("");
  const [roomName, setRoomName] = useState("");
  const [visibility, setVisibility] = useState<RoomVisibility>("private");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function closeDialog() {
    setDialog(null);
    setError("");
  }

  async function joinRoom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const roomId = roomIdFromInvite(roomCode);
    if (!roomId) {
      setError("That doesn't look like an invite link or a room code");
      return;
    }
    navigate(`/room/${roomId}`);
  }

  async function startRoom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = roomName.trim();
    if (!validRoomName(name)) {
      setError(name ? `Use ${roomNameLength}` : "Enter a room name");
      return;
    }

    setBusy(true);
    try {
      const room = await createRoom({
        name,
        visibility,
        peopleLimit: DEFAULT_PEOPLE_LIMIT,
        hostName: account.name,
      });
      navigate(`/room/${room.id}`);
    } catch {
      setError("Could not create the room. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section aria-labelledby="watch-title" className="mt-12">
        <h2 id="watch-title" className="text-2xl font-medium tracking-[-0.01em] text-secondary">Watch together</h2>
        <p className="mt-1 text-muted-foreground">
          Create a room to invite friends, or join one with a code
        </p>

        <div className="mt-6 grid gap-4 md:grid-cols-[3fr_2fr]">
          <div className="flex flex-col items-start rounded-2xl bg-secondary p-6 text-white md:p-8">
            <h3 className="text-xl font-medium">Start a room</h3>
            <p className="mt-1 text-white/70">Pick a name, then send the invite link to your friends</p>
            <Button variant="light" onClick={() => setDialog("create")} className="mt-6">
              <Plus className="size-4" aria-hidden="true" />
              Create room
            </Button>
          </div>

          <Card className="flex flex-col items-start p-6 md:p-8">
            <h3 className="text-xl font-medium text-secondary">Join a room</h3>
            <p className="mt-1 text-muted-foreground">Paste an invite link or a room code</p>
            <Button variant="outline" onClick={() => setDialog("join")} className="mt-6">
              <LogIn className="size-4" aria-hidden="true" />
              Join room
            </Button>
          </Card>
        </div>
      </section>

      <PopUp showPopUp={dialog === "join"} closePopUp={closeDialog} title="Join a room">
        <p className="mt-1 text-sm text-muted-foreground">
          Paste the invite link or enter the room code
        </p>

        <form onSubmit={joinRoom} noValidate className="mt-6 flex flex-col gap-4">
          <TextField
            id="room-code"
            label="Room link or code"
            placeholder="e.g. https://syncspace.app/room/abc123"
            value={roomCode}
            onChange={setRoomCode}
            error={error}
          />

          <Button type="submit" className="mt-1">
            <LogIn className="size-4" aria-hidden="true" />
            Join
          </Button>
        </form>
      </PopUp>

      <PopUp showPopUp={dialog === "create"} closePopUp={closeDialog} title="Create a room">
        <p className="mt-1 text-sm text-muted-foreground">
          Give your watch party a name, then invite your friends
        </p>

        <form onSubmit={startRoom} noValidate className="mt-6 flex flex-col gap-4">
          <TextField
            id="room-name"
            label="Room name"
            maxLength={MAX_ROOM_NAME}
            placeholder="e.g. Friday movie night"
            value={roomName}
            onChange={setRoomName}
            error={error}
          />

          {/* Public rooms are listed on /rooms; private ones need the invite link */}
          <fieldset>
            <legend className="text-sm font-medium text-secondary">Who can find it</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {([
                { value: "private", icon: Lock, title: "Invite only", hint: "Only people with the link" },
                { value: "public", icon: Globe, title: "Public", hint: "Listed in Browse rooms" },
              ] as const).map((option) => (
                <label
                  key={option.value}
                  className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 transition-colors ${
                    visibility === option.value
                      ? "border-secondary bg-accent/60"
                      : "border-border hover:bg-accent/30"
                  }`}
                >
                  <input
                    type="radio"
                    name="visibility"
                    value={option.value}
                    checked={visibility === option.value}
                    onChange={() => setVisibility(option.value)}
                    className="sr-only"
                  />
                  <option.icon className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden="true" />
                  <span>
                    <span className="block text-sm font-medium text-secondary">{option.title}</span>
                    <span className="block text-xs text-muted-foreground">{option.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <Button type="submit" disabled={busy} className="mt-1">
            <Plus className="size-4" aria-hidden="true" />
            {busy ? "Creating…" : "Create"}
          </Button>
        </form>
      </PopUp>
    </>
  );
}
