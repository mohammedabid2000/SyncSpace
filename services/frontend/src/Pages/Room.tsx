import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Check, Globe, Info, LogOut, Settings, Share, WifiOff } from "lucide-react";
import PopUp from "../components/PopUp";
import Logo from "../components/Logo";
import Avatar from "../components/Avatar";
import Button from "../components/Button";
import IconButton from "../components/IconButton";
import Toast from "../components/Toast";
import Badge from "../components/Badge";
import { LoadingStatus, Skeleton } from "../components/Skeleton";
import { TextField } from "../components/TextField";
import RoomSidebar from "../rooms/RoomSidebar";
import VirtualBrowser from "../rooms/VirtualBrowser";
import type { BrowserInput } from "../rooms/VirtualBrowser";
import { MAX_ROOM_NAME, roomNameLength, validRoomName } from "../rooms/roomName";
import { getRoom, inviteLinkFor, updateRoom } from "../data/rooms";
import { fixtureChat } from "../data/fixtures";
import { ROOM_ROLE_LABEL } from "../data/types";
import type { Account, Participant, Room as RoomRecord } from "../data/types";
import { useAccount } from "../auth/authContext";
import { useRoomChannel } from "../realtime/useRoomChannel";

// A room: the virtual browser on the left, chat and people on the right.
//
// The room is identified by the URL (/room/:roomId), so an invite link opens the
// same room for everyone instead of whatever the last hardcoded name happened to be.

const MAX_PEOPLE = 20;

/**
 * Loads the room, then hands it to the body below.
 *
 * The split matters: our role depends on who owns the room, and the live channel
 * seeds its state from that role on its very first render. Mounting the body
 * before the room has loaded would join us as a spectator and leave us there,
 * even in a room we host.
 */
export default function Room() {
  const { roomId = "" } = useParams();
  const navigate = useNavigate();
  const account = useAccount();

  /** The loaded room, tagged with the id it was loaded for. */
  const [loaded, setLoaded] = useState<{ roomId: string; room: RoomRecord | null } | null>(null);

  useEffect(() => {
    let active = true;
    getRoom(roomId)
      .then((result) => {
        if (active) setLoaded({ roomId, room: result });
      })
      .catch(() => {
        if (active) setLoaded({ roomId, room: null });
      });
    return () => {
      active = false;
    };
  }, [roomId]);

  // A result for a different id is a stale answer: the new one is still loading
  const current = loaded?.roomId === roomId ? loaded : null;

  if (current === null) {
    return (
      <div className="flex min-h-screen flex-col">
        <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border px-4 md:px-6">
          <Logo to="/home" compact />
          <span className="hidden h-6 w-px shrink-0 bg-secondary/15 md:block" aria-hidden="true" />
          <Skeleton className="h-5 w-40" />
        </header>
        <LoadingStatus label="Opening the room" />
        <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
          <Skeleton className="h-10 w-48 rounded-t-xl" />
          <Skeleton className="min-h-96 flex-1 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (current.room === null) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
        <h1 className="text-[32px] font-normal tracking-[-0.02em] text-secondary">
          This room could not be <span className="accent-word">opened</span>
        </h1>
        <p className="mt-4 max-w-md text-muted-foreground">
          The invite link may have expired, or the room was closed.
        </p>
        <Button onClick={() => navigate("/rooms")} className="mt-8">Browse rooms</Button>
      </main>
    );
  }

  return (
    <RoomView
      key={roomId}
      roomId={roomId}
      room={current.room}
      account={account}
      onRoomChange={(room) => setLoaded({ roomId, room })}
    />
  );
}

interface RoomViewProps {
  roomId: string;
  room: RoomRecord;
  account: Account;
  onRoomChange: (room: RoomRecord) => void;
}

function RoomView({ roomId, room, account, onRoomChange }: RoomViewProps) {
  const navigate = useNavigate();

  // Who we are inside this room. Whoever owns it is the host; everyone else
  // arrives as a spectator until the host grants control.
  const me: Participant = {
    name: account.name,
    photo: account.photo,
    online: true,
    role: room.hostName === account.name ? "host" : "spectator",
  };

  const channel = useRoomChannel(roomId, me, fixtureChat);
  const { state, role, canControl, canGrant } = channel;

  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toast, setToast] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);

  const [showSettings, setShowSettings] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftLimit, setDraftLimit] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const roomName = room.name;
  const peopleLimit = room.peopleLimit;
  const participants = state.participants;
  const minPeople = Math.max(2, participants.length);

  function openSettings() {
    setDraftName(roomName);
    setDraftLimit(String(peopleLimit));
    setSettingsError("");
    setShowSettings(true);
  }

  function closeSettings() {
    setShowSettings(false);
    setSettingsError("");
  }

  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const name = draftName.trim();
    const limit = Number(draftLimit);
    if (!validRoomName(name)) {
      setSettingsError(`The room name needs ${roomNameLength}`);
      return;
    }
    if (!Number.isInteger(limit) || limit < minPeople || limit > MAX_PEOPLE) {
      setSettingsError(`The people limit must be a whole number from ${minPeople} to ${MAX_PEOPLE}`);
      return;
    }

    setSaving(true);
    try {
      await updateRoom(room.id, { name, peopleLimit: limit });
      onRoomChange({ ...room, name, peopleLimit: limit });
      closeSettings();
      setToast("Room settings saved");
    } catch {
      setSettingsError("Could not save the settings. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(inviteLinkFor(roomId));
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setToast("Could not copy the invite link");
    }
  }

  function leaveRoom() {
    setConfirmLeave(false);
    navigate("/home");
  }

  // Input bound for the remote browser. The orchestrator endpoint is Dev 2's;
  // until it exists the events stop here, already in their final form.
  function handleInput(_input: BrowserInput) {
    // TODO(orchestrator): forward to the Neko container's input endpoint
  }

  const connectionLost = state.status === "reconnecting" || state.status === "closed";

  return (
    <div className="flex min-h-screen flex-col lg:h-screen">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-4">
          <Logo to="/home" compact />
          <span className="hidden h-6 w-px shrink-0 bg-secondary/15 md:block" aria-hidden="true" />
          <h1 className="hidden truncate text-base font-medium text-secondary md:block">{roomName}</h1>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <div className="hidden items-center gap-2 lg:flex">
            <div className="flex -space-x-2">
              {participants.map((person) => (
                <Avatar
                  key={person.name}
                  src={person.photo}
                  name={person.name}
                  className="size-8 text-xs ring-2 ring-background"
                />
              ))}
            </div>
            <span className="text-sm tabular-nums text-muted-foreground">
              {participants.length} of {peopleLimit}
            </span>
          </div>
          <span className="hidden h-6 w-px shrink-0 bg-secondary/15 lg:block" aria-hidden="true" />

          <div className="flex items-center gap-1">
            <IconButton label={copied ? "Invite link copied" : "Copy invite link"} onClick={copyLink}>
              {copied ? (
                <Check className="size-[18px] text-success" aria-hidden="true" />
              ) : (
                <Share className="size-[18px]" aria-hidden="true" />
              )}
            </IconButton>
            <span className="sr-only" aria-live="polite">{copied ? "Invite link copied" : ""}</span>

            {/* Only the host can rename the room or change its limit */}
            {canGrant && (
              <IconButton label="Room settings" onClick={openSettings}>
                <Settings className="size-[18px]" aria-hidden="true" />
              </IconButton>
            )}

            <IconButton label="Leave room" variant="danger" onClick={() => setConfirmLeave(true)}>
              <LogOut className="size-[18px]" aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      </header>

      <div className="grid flex-1 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <main className="flex min-w-0 flex-col gap-4 p-4 md:p-6 lg:min-h-0">
          <section aria-labelledby="vbrowser-title" className="flex min-w-0 flex-col lg:min-h-0 lg:flex-1">
            <h2
              id="vbrowser-title"
              className="flex h-10 w-48 max-w-full shrink-0 items-center gap-2 rounded-t-xl bg-secondary px-4 text-sm font-medium text-white/80"
            >
              <Globe className="size-4 shrink-0 text-white/60" aria-hidden="true" />
              Virtual browser
            </h2>

            {state.browserStarted ? (
              <VirtualBrowser
                canControl={canControl}
                cursors={state.cursors}
                onInput={handleInput}
                onPointer={(point) => channel.sendCursor(point.x, point.y)}
              />
            ) : (
              <div className="relative flex aspect-video min-h-96 w-full min-w-0 items-center justify-center overflow-hidden rounded-2xl rounded-tl-none bg-secondary bg-[radial-gradient(ellipse_at_50%_45%,#17364D_0%,#0D2434_65%)] text-white lg:aspect-auto lg:min-h-0 lg:flex-1">
                <div className="flex max-w-xl flex-col items-center px-6 text-center">
                  <h3 className="text-[32px] font-normal leading-[1.1] tracking-[-0.02em] md:text-[44px]">
                    Nothing on screen <span className="accent-word">yet</span>
                  </h3>
                  <p className="mt-4 max-w-md leading-relaxed text-white/70">
                    {canGrant
                      ? "Start the virtual browser for everyone. Then open any site and watch in sync."
                      : "The host starts the virtual browser for everyone."}
                  </p>
                  {canGrant && (
                    // TODO(orchestrator): ask the orchestrator to spawn the Neko
                    // container, then pass its MediaStream to <VirtualBrowser>
                    <Button variant="primary" size="lg" onClick={() => channel.setBrowserStarted(true)} className="mt-8">
                      Start the browser
                    </Button>
                  )}
                </div>
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            {connectionLost ? (
              <p role="status" className="flex items-center gap-2 text-destructive">
                <WifiOff className="size-4" aria-hidden="true" />
                {state.status === "reconnecting" ? "Reconnecting to the room…" : "Connection lost"}
              </p>
            ) : (
              <p className="flex items-center gap-2 text-secondary">
                <span className="size-2 rounded-full bg-success" aria-hidden="true" />
                Room connected
              </p>
            )}

            <p className="flex items-center gap-1.5 text-muted-foreground">
              Browser control
              <Badge tone={canControl ? "primary" : "secondary"}>{ROOM_ROLE_LABEL[role]}</Badge>
              <Info
                className="size-4"
                aria-label={
                  canControl
                    ? "You can click and type in the virtual browser"
                    : "Ask the host for control to click and type"
                }
              />
            </p>
          </div>
        </main>

        <RoomSidebar channel={channel} me={account.name} />
      </div>

      <PopUp showPopUp={showSettings} closePopUp={closeSettings} title="Room settings">
        <form onSubmit={saveSettings} noValidate className="mt-6 flex flex-col gap-4">
          <TextField
            id="settings-room-name"
            label="Room name"
            maxLength={MAX_ROOM_NAME}
            value={draftName}
            onChange={setDraftName}
          />
          <TextField
            id="settings-people-limit"
            label="People limit"
            type="number"
            min={minPeople}
            max={MAX_PEOPLE}
            step={1}
            value={draftLimit}
            onChange={setDraftLimit}
            hint={`Between ${minPeople} and ${MAX_PEOPLE}. ${participants.length} people are in the room now.`}
          />

          {settingsError && (
            <p role="alert" className="text-[13px] text-destructive">{settingsError}</p>
          )}

          <Button type="submit" disabled={saving} className="mt-1">
            {saving ? "Saving…" : "Save"}
          </Button>
        </form>
      </PopUp>

      <PopUp showPopUp={confirmLeave} closePopUp={() => setConfirmLeave(false)} title="Leave this room?">
        <p className="mt-2 text-muted-foreground">You can come back later with the invite link</p>
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="subtle" onClick={() => setConfirmLeave(false)}>Cancel</Button>
          <Button variant="danger" onClick={leaveRoom}>
            <LogOut className="size-4" aria-hidden="true" />
            Leave room
          </Button>
        </div>
      </PopUp>

      {/* Our own confirmations and the room's notices share one toast */}
      <Toast
        message={channel.notice ?? toast}
        onDone={() => (channel.notice ? channel.clearNotice() : setToast(""))}
      />
    </div>
  );
}
